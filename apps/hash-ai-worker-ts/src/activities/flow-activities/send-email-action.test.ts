import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-flow-context.js";
import { sendEmailAction } from "./send-email-action.js";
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

const currentContext = vi.hoisted(() => vi.fn());

vi.mock("@temporalio/activity", () => ({
  Context: { current: currentContext },
}));

const onAttempt = (attempt: number) =>
  currentContext.mockReturnValue({ info: { attempt }, log: { warn: vi.fn() } });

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
  onAttempt(1);
  vi.mocked(getUserEmail).mockReset().mockResolvedValue("starter@example.com");
  startedBy({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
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
      run({
        body: `Hi <b>Ada</b> & "co",\r\n\nSee <script>alert('1')</script>`,
      }),
    ).resolves.toEqual(sent);

    expect(getUserEmail).toHaveBeenCalledWith("starter");
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      to: "ada@hash.ai",
      replyTo: "starter@example.com",
      subject: "Your order",
      text: `Hi <b>Ada</b> & "co",\r\n\nSee <script>alert('1')</script>`,
      html: "Hi &lt;b&gt;Ada&lt;/b&gt; &amp; &quot;co&quot;,<br><br>See &lt;script&gt;alert(&#39;1&#39;)&lt;/script&gt;",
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
    ["more than one recipient", { to: "eve@example.com, ada@hash.ai" }],
    ["an empty subject", { subject: " \n " }],
    ["an empty body", { body: "  " }],
  ])("fails without sending for %s", async (_, params) => {
    await expect(run(params)).resolves.toMatchObject({
      code: StatusCode.InvalidArgument,
    });

    expect(sendMail).not.toHaveBeenCalled();
  });

  describe("outside production", () => {
    it.each(["ada@example.com", "ada@nothash.ai"])(
      "doesn't send to %s",
      async (to) => {
        await expect(run({ to })).resolves.toMatchObject({
          code: StatusCode.PermissionDenied,
        });

        expect(sendMail).not.toHaveBeenCalled();
      },
    );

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

  it("fails when the worker has no email transporter", async () => {
    vi.mocked(getEmailTransporter).mockReturnValue(null);

    await expect(run()).resolves.toMatchObject({
      code: StatusCode.FailedPrecondition,
    });
  });

  /* Thrown, it would make Temporal start another attempt, which reports that the email may have been sent. */
  it("fails when the worker's email settings are incomplete", async () => {
    vi.mocked(getEmailTransporter).mockImplementation(() => {
      throw new Error("Environment variable AWS_REGION is not set");
    });

    await expect(run()).resolves.toMatchObject({
      code: StatusCode.FailedPrecondition,
      message: expect.stringContaining("AWS_REGION") as string,
    });
  });

  describe("when the send fails", () => {
    const sendFailure = (outcome: EmailSendFailureOutcome) =>
      new EmailSendError(outcome, new Error("SES said no"));

    /** Runs the step through the waits between its tries. */
    const runThroughTries = async () => {
      vi.useFakeTimers();

      const result = run();

      await vi.runAllTimersAsync();

      return result;
    };

    it("tries again within the attempt when the email wasn't sent but may be later", async () => {
      sendMail.mockRejectedValueOnce(sendFailure("unavailable"));

      await expect(runThroughTries()).resolves.toEqual(sent);

      expect(sendMail).toHaveBeenCalledTimes(2);
    });

    it("fails the step, rather than throwing for another attempt, when three tries didn't send the email", async () => {
      sendMail.mockRejectedValue(sendFailure("unavailable"));

      await expect(runThroughTries()).resolves.toMatchObject({
        code: StatusCode.Unavailable,
        message: "The email wasn't sent: SES said no",
      });

      expect(sendMail).toHaveBeenCalledTimes(3);
    });

    it("fails the step without trying again when the provider refused the email", async () => {
      sendMail.mockRejectedValue(sendFailure("rejected"));

      await expect(runThroughTries()).resolves.toMatchObject({
        code: StatusCode.FailedPrecondition,
        message: "The email wasn't sent: SES said no",
      });

      expect(sendMail).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the provider may have accepted the email", sendFailure("unknown")],
      ["the transporter throws something else", new Error("socket hang up")],
    ])(
      "fails the step without trying again, saying the email may have been sent, when %s",
      async (_, error) => {
        sendMail.mockRejectedValue(error);

        await expect(runThroughTries()).resolves.toMatchObject({
          code: StatusCode.Unknown,
          message: expect.stringContaining("may have been sent") as string,
        });

        /* A second try could send the email twice. */
        expect(sendMail).toHaveBeenCalledTimes(1);
      },
    );

    it("tries again when looking up who started the run fails, and fails the step without sending if it keeps failing", async () => {
      vi.mocked(getUserEmail).mockRejectedValueOnce(
        new Error("Graph unavailable"),
      );

      await expect(runThroughTries()).resolves.toEqual(sent);

      vi.mocked(getUserEmail).mockRejectedValue(new Error("Graph unavailable"));
      sendMail.mockClear();

      await expect(runThroughTries()).resolves.toMatchObject({
        code: StatusCode.Unavailable,
        message: "The email wasn't sent: Graph unavailable",
      });

      expect(sendMail).not.toHaveBeenCalled();
    });
  });

  it("doesn't send on a later attempt, as the one before may have sent the email", async () => {
    onAttempt(2);

    await expect(run()).resolves.toMatchObject({
      code: StatusCode.Unknown,
      message: expect.stringContaining("may have been sent") as string,
    });

    expect(sendMail).not.toHaveBeenCalled();
  });
});
