import { createServer } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EmailSendError } from "./shared/email-transporter.js";
import { SmtpEmailTransporter } from "./smtp-email-transporter.js";

import type { AddressInfo, Server } from "node:net";

/** How the stand-in for an SMTP server treats the next email: what it answers to `RCPT TO`, and to the message. */
let behavior: {
  recipient: string;
  /** `null` to close the connection once it has the message, without answering. */
  message: string | null;
};

let server: Server;

beforeAll(async () => {
  server = createServer((socket) => {
    let receivingMessage = false;

    socket.write("220 localhost ESMTP\r\n");

    socket.on("data", (data) => {
      const text = data.toString("utf-8");

      if (receivingMessage) {
        if (text.endsWith("\r\n.\r\n")) {
          receivingMessage = false;

          if (behavior.message === null) {
            socket.destroy();
          } else {
            socket.write(`${behavior.message}\r\n`);
          }
        }
      } else if (/^EHLO/i.test(text)) {
        socket.write("250 localhost\r\n");
      } else if (/^RCPT TO/i.test(text)) {
        socket.write(`${behavior.recipient}\r\n`);
      } else if (/^DATA/i.test(text)) {
        receivingMessage = true;
        socket.write("354 Go ahead\r\n");
      } else if (/^QUIT/i.test(text)) {
        socket.end("221 Bye\r\n");
      } else {
        socket.write("250 OK\r\n");
      }
    });

    socket.on("error", () => {});
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  process.env.SMTP_SERVER_HOST = "127.0.0.1";
});

afterAll(() => {
  server.close();
});

const email = { to: "ada@hash.ai", subject: "Hello", html: "<p>Hi</p>" };

const send = (port = (server.address() as AddressInfo).port) => {
  process.env.SMTP_SERVER_PORT = String(port);

  return new SmtpEmailTransporter({ from: "ops@hash.ai" }).sendMail(email);
};

const failedSendOutcome = async (port?: number) => {
  const error: unknown = await send(port).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );

  expect(error).toBeInstanceOf(EmailSendError);

  return (error as EmailSendError).outcome;
};

describe("SmtpEmailTransporter", () => {
  it("returns the Message-ID of an email the server accepts", async () => {
    behavior = { recipient: "250 OK", message: "250 Queued" };

    const { messageId } = await send();

    expect(messageId).toMatch(/^<.+@hash\.ai>$/);
  });

  it("reports an email the server refuses as rejected", async () => {
    behavior = { recipient: "550 No such user", message: "250 Queued" };

    await expect(failedSendOutcome()).resolves.toBe("rejected");
  });

  it("reports an email the server can't take for now as unavailable", async () => {
    behavior = { recipient: "250 OK", message: "451 Try again later" };

    await expect(failedSendOutcome()).resolves.toBe("unavailable");
  });

  it("reports an answer to the message that is neither success nor an error as unknown", async () => {
    behavior = { recipient: "250 OK", message: "354 Go ahead" };

    await expect(failedSendOutcome()).resolves.toBe("unknown");
  });

  it("reports a server that can't be reached as unavailable", async () => {
    /* A port nothing listens on. */
    await expect(failedSendOutcome(1)).resolves.toBe("unavailable");
  });

  it("reports a connection that drops once the server has the message as unknown", async () => {
    behavior = { recipient: "250 OK", message: null };

    await expect(failedSendOutcome()).resolves.toBe("unknown");
  });
});
