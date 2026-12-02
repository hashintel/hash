import { createServer } from "node:http";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AwsSesEmailTransporter } from "./aws-ses-email-transporter.js";
import { EmailSendError } from "./shared/email-transporter.js";

import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type SesRequest = {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  /** The email as sent, with its headers. */
  raw: string;
};

/** The requests the stand-in for SES received, and how it answers the next ones. */
const requests: SesRequest[] = [];
let answer: (response: ServerResponse) => void;

const answerWith =
  (status: number, body: object, errorType?: string) =>
  (response: ServerResponse) => {
    response.writeHead(status, {
      "content-type": "application/json",
      ...(errorType ? { "x-amzn-errortype": errorType } : {}),
    });
    response.end(JSON.stringify(body));
  };

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }

  return Buffer.concat(chunks).toString("utf-8");
};

let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const sent = JSON.parse(body) as Omit<SesRequest, "raw"> & {
        Content: { Raw: { Data: string } };
      };

      requests.push({
        FromEmailAddress: sent.FromEmailAddress,
        Destination: sent.Destination,
        raw: Buffer.from(sent.Content.Raw.Data, "base64").toString("utf-8"),
      });

      answer(response);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  /* The AWS SDK reads these when a client is created. */
  process.env.AWS_ENDPOINT_URL_SESV2 = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.AWS_ACCESS_KEY_ID = "test";
  process.env.AWS_SECRET_ACCESS_KEY = "test";
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  requests.length = 0;
});

const singleAttempt = { connectionTimeoutMs: 1_000, responseTimeoutMs: 300 };

const createTransporter = (
  config: Partial<ConstructorParameters<typeof AwsSesEmailTransporter>[0]> = {},
) =>
  new AwsSesEmailTransporter({
    from: "ops@hash.ai",
    region: "us-east-1",
    ...config,
  });

const email = {
  to: "ada@hash.ai",
  subject: "Order shipped",
  html: "<p>Hi <b>Ada</b></p>",
};

/** What became of the email, as the transporter reports a send that failed. */
const failedSendOutcome = async (transporter: AwsSesEmailTransporter) => {
  const error: unknown = await transporter.sendMail(email).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );

  expect(error).toBeInstanceOf(EmailSendError);

  return (error as EmailSendError).outcome;
};

describe("AwsSesEmailTransporter", () => {
  it("returns the ID SES gives the email, and sends it from and to the addresses given", async () => {
    answer = answerWith(200, { MessageId: "0100018f-abc-000000" });

    await expect(
      createTransporter({ subjectPrefix: "[STAGING SITE] " }).sendMail({
        ...email,
        from: "flows@hash.ai",
        replyTo: "grace@example.com",
        text: "Hi Ada, in plain text",
      }),
    ).resolves.toEqual({ messageId: "0100018f-abc-000000" });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      FromEmailAddress: "flows@hash.ai",
      Destination: { ToAddresses: ["ada@hash.ai"] },
    });

    const { raw } = requests[0]!;

    expect(raw).toMatch(/^From: flows@hash\.ai\r$/m);
    expect(raw).toMatch(/^Reply-To: grace@example\.com\r$/m);
    expect(raw).toMatch(/^Subject: \[STAGING SITE\] Order shipped\r$/m);
    expect(raw).toContain("Hi Ada, in plain text");
    expect(raw).toContain("<p>Hi <b>Ada</b></p>");
  });

  it("sends from its own sender, with the HTML as text, when the email gives neither", async () => {
    answer = answerWith(200, { MessageId: "id" });

    await createTransporter().sendMail(email);

    const { raw } = requests[0]!;

    expect(raw).toMatch(/^From: ops@hash\.ai\r$/m);
    expect(raw).not.toMatch(/^Reply-To:/m);
    expect(raw).toContain("Hi Ada\r\n");
  });

  it.each([
    [
      "rejected, for an email SES refuses",
      answerWith(
        400,
        { message: "Email address is not verified." },
        "MessageRejected",
      ),
      "rejected",
    ],
    [
      "rejected, for a request SES doesn't authorize",
      answerWith(403, { message: "Not authorized" }, "AccessDeniedException"),
      "rejected",
    ],
    [
      "unavailable, while SES is throttling",
      answerWith(
        429,
        { message: "Maximum sending rate exceeded." },
        "TooManyRequestsException",
      ),
      "unavailable",
    ],
    [
      "unknown, when SES fails while handling the email",
      answerWith(500, { message: "Internal failure" }),
      "unknown",
    ],
    ["unknown, when SES doesn't answer in time", () => {}, "unknown"],
  ])("reports a failed send as %s", async (_, sesAnswer, outcome) => {
    answer = sesAnswer;

    await expect(
      failedSendOutcome(createTransporter({ singleAttempt })),
    ).resolves.toBe(outcome);

    /* One request each: trying again could send the email twice. */
    expect(requests).toHaveLength(1);
  });

  it("reports a failed send as unavailable when SES can't be reached", async () => {
    const endpoint = process.env.AWS_ENDPOINT_URL_SESV2;

    /* A port nothing listens on. */
    process.env.AWS_ENDPOINT_URL_SESV2 = "http://127.0.0.1:1";

    try {
      await expect(
        failedSendOutcome(createTransporter({ singleAttempt })),
      ).resolves.toBe("unavailable");
    } finally {
      process.env.AWS_ENDPOINT_URL_SESV2 = endpoint;
    }
  });

  it("tries a failed request again unless told to make a single attempt", async () => {
    answer = answerWith(500, { message: "Internal failure" });

    await expect(failedSendOutcome(createTransporter())).resolves.toBe(
      "unknown",
    );

    expect(requests.length).toBeGreaterThan(1);
  });
});
