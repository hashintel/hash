import {
  ApplicationFailure,
  DefaultFailureConverter,
  defaultPayloadConverter,
} from "@temporalio/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-flow-context.js";
import { sendEmailAction } from "./send-email-action.js";
import { getEarlierAttempt } from "./send-email-action/get-earlier-attempt.js";
import { getEmailTransporter } from "./send-email-action/get-email-transporter.js";
import { getUserEmail } from "./send-email-action/get-user-email.js";

import type { EmailSendFailureOutcome } from "@local/hash-backend-utils/email";
import type { StepInput } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("../shared/get-flow-context.js", () => ({ getFlowContext: vi.fn() }));
vi.mock("./send-email-action/get-user-email.js", () => ({
  getUserEmail: vi.fn(),
}));
vi.mock("./send-email-action/get-email-transporter.js", () => ({
  getEmailTransporter: vi.fn(),
}));
vi.mock("./send-email-action/get-earlier-attempt.js", () => ({
  emailNotSentFailureType: "EmailNotSent",
  getEarlierAttempt: vi.fn(),
}));

const sendMail = vi.fn();

const startedBy = (run: { flowTriggerEntityId?: string }) =>
  vi.mocked(getFlowContext).mockResolvedValue({
    userAuthentication: { actorId: "starter" },
    ...run,
  } as Awaited<ReturnType<typeof getFlowContext>>);

beforeEach(() => {
  vi.stubEnv("ENVIRONMENT", "staging");

  sendMail.mockReset().mockResolvedValue({ messageId: "ses-message-id" });
  vi.mocked(getEmailTransporter).mockReset().mockReturnValue({ sendMail });
  vi.mocked(getEarlierAttempt).mockReset().mockResolvedValue({
    outcome: "none",
  });
  vi.mocked(getUserEmail).mockReset().mockResolvedValue("starter@example.com");
  startedBy({});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const run = (
  params: {
    to?: string;
    subject?: string;
    body?: string;
    replyTo?: string;
  } = {},
) =>
  sendEmailAction({
    inputs: Object.entries({
      to: "ada@hash.ai",
      subject: "Your order",
      body: "Hi Ada,\n\nThanks!",
      ...params,
    }).map(([inputName, value]): StepInput => ({
      inputName,
      payload: { kind: "Text", value },
    })),
  });

const sent = {
  code: StatusCode.Ok,
  contents: [
    {
      outputs: [
        {
          outputName: "messageId",
          payload: { kind: "Text", value: "ses-message-id" },
        },
      ],
    },
  ],
};

describe("sendEmailAction", () => {
  it("sends the body as plain text, with replies going to the person who started the run", async () => {
    await expect(
      run({ body: "Hi <b>Ada</b> & co,\n\nSee <script>alert(1)</script>" }),
    ).resolves.toEqual(sent);

    expect(getUserEmail).toHaveBeenCalledWith("starter");
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      to: "ada@hash.ai",
      replyTo: "starter@example.com",
      subject: "Your order",
      text: "Hi <b>Ada</b> & co,\n\nSee <script>alert(1)</script>",
      html: '<div style="white-space: pre-wrap">Hi &lt;b&gt;Ada&lt;/b&gt; &amp; co,\n\nSee &lt;script&gt;alert(1)&lt;/script&gt;</div>',
    });
  });

  it("sends replies to the address given instead, without looking up who started the run", async () => {
    await expect(run({ replyTo: " grace@example.com " })).resolves.toEqual(
      sent,
    );

    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      replyTo: "grace@example.com",
    });
    expect(getUserEmail).not.toHaveBeenCalled();
  });

  it("keeps the subject on one line, so that it can't add a header", async () => {
    await run({ subject: "Your order\r\nBcc: eve@example.com" });

    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      subject: "Your order Bcc: eve@example.com",
    });
  });

  it.each([
    ["more than one recipient", { to: "ada@hash.ai, eve@hash.ai" }],
    ["a Reply-to that isn't an address", { replyTo: "Grace <grace@x.com>" }],
    ["an empty subject", { subject: " \n " }],
    ["an empty body", { body: "  " }],
  ])("fails without sending for %s", async (_, params) => {
    await expect(run(params)).resolves.toMatchObject({
      code: StatusCode.InvalidArgument,
    });

    expect(sendMail).not.toHaveBeenCalled();
  });

  describe("outside production", () => {
    it.each([
      "ada@example.com",
      "ada@nothash.ai",
      "ada@hash.ai.example.com",
      "hash.ai@example.com",
    ])("doesn't send to %s", async (to) => {
      await expect(run({ to })).resolves.toMatchObject({
        code: StatusCode.PermissionDenied,
      });

      expect(sendMail).not.toHaveBeenCalled();
    });

    it("doesn't send to another domain in an environment that doesn't say which it is", async () => {
      vi.stubEnv("ENVIRONMENT", undefined);

      await expect(run({ to: "ada@example.com" })).resolves.toMatchObject({
        code: StatusCode.PermissionDenied,
      });
    });

    it("sends to a hash.ai address however its domain is written", async () => {
      await expect(run({ to: "Ada@HASH.ai" })).resolves.toEqual(sent);
    });
  });

  it("sends to any domain in production", async () => {
    vi.stubEnv("ENVIRONMENT", "production");

    await expect(run({ to: "ada@example.com" })).resolves.toEqual(sent);
  });

  describe("in a run a schedule started", () => {
    beforeEach(() => {
      startedBy({ flowTriggerEntityId: "schedule" });
    });

    it("fails without sending unless given a Reply-to, as nobody started the run", async () => {
      await expect(run()).resolves.toMatchObject({
        code: StatusCode.FailedPrecondition,
        message: expect.stringContaining("Reply-to") as string,
      });

      expect(sendMail).not.toHaveBeenCalled();
    });

    it("sends with the Reply-to given", async () => {
      await expect(run({ replyTo: "grace@example.com" })).resolves.toEqual(
        sent,
      );
    });
  });

  it("fails without retrying when the worker has no email transporter", async () => {
    vi.mocked(getEmailTransporter).mockReturnValue(null);

    await expect(run()).resolves.toMatchObject({
      code: StatusCode.FailedPrecondition,
    });
  });

  describe("when the send fails", () => {
    const failSendWith = (outcome: EmailSendFailureOutcome) =>
      sendMail.mockRejectedValue(
        new EmailSendError(outcome, new Error("SES said no")),
      );

    it("throws for Temporal to try again when the email wasn't sent but may be later", async () => {
      failSendWith("unavailable");

      const error: unknown = await run().catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(ApplicationFailure);
      expect(error).toMatchObject({ type: "EmailNotSent" });
      expect((error as ApplicationFailure).nonRetryable).toBeFalsy();
    });

    it("throws a failure small enough for Temporal to keep, with its type, for the next attempt", async () => {
      sendMail.mockRejectedValue(
        new EmailSendError(
          "unavailable",
          new Error("Throttled ".repeat(1_000)),
        ),
      );

      const error: unknown = await run().catch((thrown: unknown) => thrown);

      const failure = new DefaultFailureConverter().errorToFailure(
        error,
        defaultPayloadConverter,
      );

      expect(failure.applicationFailureInfo?.type).toBe("EmailNotSent");
      /* Temporal warns about a failure of over 2 KB, and drops one of over 4 KB. */
      expect(Buffer.byteLength(JSON.stringify(failure))).toBeLessThan(2_000);
    });

    it("fails the step without another attempt when the provider refused the email", async () => {
      failSendWith("rejected");

      await expect(run()).resolves.toMatchObject({
        code: StatusCode.FailedPrecondition,
        message: "The email wasn't sent: SES said no",
      });
    });

    it.each([
      [
        "the provider may have accepted the email",
        () => failSendWith("unknown"),
      ],
      [
        "the transporter throws something else",
        () => sendMail.mockRejectedValue(new Error("socket hang up")),
      ],
    ])(
      "fails the step without another attempt, saying the email may have been sent, when %s",
      async (_, failSend) => {
        failSend();

        await expect(run()).resolves.toMatchObject({
          code: StatusCode.Unknown,
          message: expect.stringContaining("may have been sent") as string,
        });
      },
    );
  });

  describe("on a later attempt", () => {
    it("doesn't send again when the attempt before may have sent the email", async () => {
      vi.mocked(getEarlierAttempt).mockResolvedValue({
        outcome: "unknown",
        reason: "activity StartToClose timeout",
      });

      await expect(run()).resolves.toMatchObject({
        code: StatusCode.Unknown,
        message: expect.stringContaining(
          "activity StartToClose timeout",
        ) as string,
      });

      expect(sendMail).not.toHaveBeenCalled();
    });

    it("sends when the attempt before said it didn't", async () => {
      vi.mocked(getEarlierAttempt).mockResolvedValue({ outcome: "notSent" });

      await expect(run()).resolves.toEqual(sent);
    });
  });

  it("throws for Temporal to try again, marked as not sent, when it fails before sending", async () => {
    vi.mocked(getUserEmail).mockRejectedValue(new Error("Graph unavailable"));

    await expect(run()).rejects.toMatchObject({
      type: "EmailNotSent",
      message: expect.stringContaining("Graph unavailable") as string,
    });

    expect(sendMail).not.toHaveBeenCalled();
  });
});
