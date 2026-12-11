import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { getBaseWorkflowParams } from "@local/hash-backend-utils/flows/get-flow-context";
import { StatusCode } from "@local/status";

import { getTemporalClient } from "../shared/get-flow-context.js";
import { sendEmailAction } from "./send-email-action.js";
import { getEmailTransporter } from "./send-email-action/get-email-transporter.js";
import { reserveEmailSend } from "./send-email-action/reserve-email-send.js";

import type { EmailSendFailureOutcome } from "@local/hash-backend-utils/email";
import type { StepInput } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("@local/hash-backend-utils/flows/get-flow-context", () => ({
  getBaseWorkflowParams: vi.fn(),
}));
vi.mock("../shared/get-flow-context.js", () => ({
  getTemporalClient: vi.fn(),
}));
vi.mock("./send-email-action/reserve-email-send.js", () => ({
  reserveEmailSend: vi.fn(),
}));
vi.mock("./send-email-action/get-email-transporter.js", () => ({
  getEmailTransporter: vi.fn(),
}));

const currentContext = vi.hoisted(() => vi.fn());
const captureException = vi.hoisted(() => vi.fn());

vi.mock("@temporalio/activity", () => ({
  Context: { current: currentContext },
}));
vi.mock("@sentry/node", () => ({ captureException }));

const temporalClient = {};
let cancellation: AbortController;
let warnLog: ReturnType<typeof vi.fn>;
let errorLog: ReturnType<typeof vi.fn>;

const onAttempt = (attempt: number) =>
  currentContext.mockReturnValue({
    info: { attempt, workflowExecution: { workflowId: "flow-run" } },
    log: { warn: warnLog, error: errorLog },
    heartbeat: vi.fn(),
    cancellationSignal: cancellation.signal,
  });

const sendMail = vi.fn();

beforeEach(() => {
  vi.stubEnv("ENVIRONMENT", "staging");

  sendMail.mockReset().mockResolvedValue({ messageId: "ses-message-id" });
  vi.mocked(getEmailTransporter).mockReset().mockReturnValue({ sendMail });
  cancellation = new AbortController();
  warnLog = vi.fn();
  errorLog = vi.fn();
  captureException.mockReset();
  onAttempt(1);
  vi.mocked(getTemporalClient)
    .mockReset()
    .mockResolvedValue(
      temporalClient as Awaited<ReturnType<typeof getTemporalClient>>,
    );
  vi.mocked(reserveEmailSend).mockReset().mockResolvedValue(true);
  vi.mocked(getBaseWorkflowParams)
    .mockReset()
    .mockResolvedValue({
      userAuthentication: { actorId: "starter" },
      webId: "web",
    } as Awaited<ReturnType<typeof getBaseWorkflowParams>>);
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
  it("sends the body as plain text without setting Reply-To by default", async () => {
    await expect(
      run({
        body: `Hi <b>Ada</b> & "co",\r\n\nSee <script>alert('1')</script>`,
      }),
    ).resolves.toEqual(sent);

    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      to: "ada@hash.ai",
      subject: "Your order",
      text: `Hi <b>Ada</b> & "co",\r\n\nSee <script>alert('1')</script>`,
      html: "Hi &lt;b&gt;Ada&lt;/b&gt; &amp; &quot;co&quot;,<br><br>See &lt;script&gt;alert(&#39;1&#39;)&lt;/script&gt;",
    });
  });

  it("recovers from a transient workflow history read before reserving a send", async () => {
    vi.useFakeTimers();
    vi.mocked(getBaseWorkflowParams).mockRejectedValueOnce(
      new Error("Unavailable"),
    );

    const result = run();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(result).resolves.toEqual(sent);
    expect(getBaseWorkflowParams).toHaveBeenLastCalledWith({
      temporalClient,
      workflowId: "flow-run",
    });
    expect(reserveEmailSend).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("uses the explicitly supplied Reply-To", async () => {
    await expect(run({ replyTo: " grace@example.com " })).resolves.toEqual(
      sent,
    );

    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      replyTo: "grace@example.com",
    });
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

  it("omits a whitespace-only Reply-To", async () => {
    await expect(run({ replyTo: "  " })).resolves.toEqual(sent);
    expect(sendMail.mock.calls[0]![0]).not.toHaveProperty("replyTo");
  });

  it("fails without sending when the shared allowance is exhausted", async () => {
    vi.mocked(reserveEmailSend).mockResolvedValue(false);
    await expect(run({ replyTo: "grace@example.com" })).resolves.toMatchObject({
      code: StatusCode.ResourceExhausted,
    });
    expect(reserveEmailSend).toHaveBeenCalledExactlyOnceWith({
      actorId: "starter",
      webId: "web",
      to: "ada@hash.ai",
    });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("sends and reports the error when the allowance store is unavailable", async () => {
    const redisError = Object.assign(
      new Error("connect ECONNREFUSED 10.0.0.5:6379"),
      { code: "ECONNREFUSED" },
    );
    vi.mocked(reserveEmailSend).mockRejectedValue(redisError);
    await expect(run()).resolves.toEqual(sent);
    expect(captureException).toHaveBeenCalledExactlyOnceWith(redisError);
    expect(errorLog).toHaveBeenCalledWith(
      "Flow email allowance could not be reserved, sending without it",
      {
        errorName: "Error",
        errorMessage: "connect ECONNREFUSED 10.0.0.5:6379",
        errorCode: "ECONNREFUSED",
      },
    );
    expect(sendMail).toHaveBeenCalledOnce();
  });

  it("fails without sending in production when the allowance store is unavailable", async () => {
    vi.stubEnv("ENVIRONMENT", "production");
    const redisError = new Error("connect ECONNREFUSED 10.0.0.5:6379");
    vi.mocked(reserveEmailSend).mockRejectedValue(redisError);

    await expect(run({ to: "ada@example.com" })).resolves.toMatchObject({
      code: StatusCode.Unavailable,
      message: "The email could not be sent. Try again later.",
    });
    expect(captureException).toHaveBeenCalledExactlyOnceWith(redisError);
    expect(sendMail).not.toHaveBeenCalled();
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
      message: "This HASH instance isn't set up to send emails from flows.",
    });
  });

  describe("when the send fails", () => {
    const sendFailure = (outcome: EmailSendFailureOutcome) =>
      new EmailSendError(outcome, new Error("SES said no"));

    /** Runs the step through the waits between its tries. */
    const runThroughTries = async () => {
      vi.useFakeTimers();

      const result = run();

      await vi.advanceTimersByTimeAsync(3_000);

      return result;
    };

    it("tries again within the attempt when the email wasn't sent but may be later", async () => {
      sendMail.mockRejectedValueOnce(sendFailure("unavailable"));

      await expect(runThroughTries()).resolves.toEqual(sent);

      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(reserveEmailSend).toHaveBeenCalledTimes(1);
    });

    it("fails the step, rather than throwing for another attempt, when three tries didn't send the email", async () => {
      sendMail.mockRejectedValue(sendFailure("unavailable"));

      await expect(runThroughTries()).resolves.toMatchObject({
        code: StatusCode.Unavailable,
        message: "The email provider is unavailable. Try again later.",
      });

      expect(sendMail).toHaveBeenCalledTimes(3);
    });

    it("fails the step without trying again when the provider refused the email", async () => {
      sendMail.mockRejectedValue(sendFailure("rejected"));

      await expect(runThroughTries()).resolves.toMatchObject({
        code: StatusCode.FailedPrecondition,
        message: "The email provider rejected the message.",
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
  });

  it("stops when cancelled during the send reservation", async () => {
    const cancelled = new Error("cancelled");
    vi.mocked(reserveEmailSend).mockImplementation(() => {
      cancellation.abort(cancelled);
      return Promise.resolve(true);
    });

    await expect(run()).rejects.toBe(cancelled);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("stops when cancelled during the retry delay", async () => {
    vi.useFakeTimers();
    const cancelled = new Error("cancelled");
    sendMail.mockRejectedValueOnce(
      new EmailSendError("unavailable", new Error("Provider unavailable")),
    );

    const result = run();
    const outcome = result.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(500);
    expect(sendMail).toHaveBeenCalledTimes(1);

    cancellation.abort(cancelled);
    await vi.advanceTimersByTimeAsync(500);

    await expect(outcome).resolves.toBe(cancelled);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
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
