import * as Sentry from "@sentry/node";
import { Context } from "@temporalio/activity";
import { backOff } from "exponential-backoff";
import escape from "lodash/escape.js";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { getBaseWorkflowParams } from "@local/hash-backend-utils/flows/get-flow-context";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { validateEmailAddress } from "@local/hash-isomorphic-utils/flows/email-address";
import { StatusCode } from "@local/status";

import { getTemporalClient } from "../shared/get-flow-context.js";
import { getEmailTransporter } from "./send-email-action/get-email-transporter.js";
import { reserveEmailSend } from "./send-email-action/reserve-email-send.js";

import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type { Status } from "@local/status";

/**
 * The only domain emails can be sent to unless `ENVIRONMENT` is `production`, so that a deployment that doesn't say
 * which it is can't email anyone outside HASH.
 */
const restrictedRecipientDomain = "hash.ai";

const failure = (code: StatusCode, message: string): Status<never> => ({
  code,
  message,
  contents: [],
});

const notSetUp = "This HASH instance isn't set up to send emails from flows.";

const maxTries = 3;

/** Error details for worker logs. Run viewers only see the step's fixed failure messages. */
const errorSummary = (error: unknown): Record<string, string | number> => {
  const summary: Record<string, string | number> = {};

  if (error instanceof Error) {
    summary.errorName = error.name;
    summary.errorMessage = error.message;
  }

  if (typeof error === "object" && error !== null) {
    if (
      "code" in error &&
      (typeof error.code === "string" || typeof error.code === "number")
    ) {
      summary.errorCode = error.code;
    }

    if ("responseCode" in error && typeof error.responseCode === "number") {
      summary.statusCode = error.responseCode;
    } else if (
      "$metadata" in error &&
      typeof error.$metadata === "object" &&
      error.$metadata !== null &&
      "httpStatusCode" in error.$metadata &&
      typeof error.$metadata.httpStatusCode === "number"
    ) {
      summary.statusCode = error.$metadata.httpStatusCode;
    }
  }

  return summary;
};

/**
 * The body as HTML, escaped: it can come from a model or an entity, so none of it is sent as markup. Its line breaks
 * are `<br>`s, as not every email client keeps them for `white-space`.
 */
const plainTextToHtml = (text: string) =>
  escape(text).replace(/\r\n?|\n/g, "<br>");

/**
 * Sends one plain-text email to one address and returns the ID the provider gave it.
 *
 * SES can't tell an email it is sent again from a new one, so the step never retries an email that may already have
 * been sent:
 * - Only the step's first attempt sends. Temporal starts another when one times out or its worker stops, which can be
 *   after SES took the email, so a later attempt fails the step saying the email may have been sent.
 * - A send that failed before SES took the email (it was unreachable or throttling) is tried again within the attempt.
 * - An email the provider refused fails the step.
 * - A send that ended without an answer fails the step saying the email may have been sent.
 *
 * Resetting the run to a checkpoint before the step does send it again: a reset discards everything the run did after
 * that point and runs it again, as a new first attempt, from inputs that may now differ. Someone who resets a run asks
 * for that, so the step doesn't keep a record of its send that would outlive the reset.
 */
export const sendEmailAction: FlowActionActivity<"sendEmail"> = async ({
  inputs,
}) => {
  const {
    to: toInput,
    subject: subjectInput,
    body,
    replyTo: replyToInput,
  } = getSimplifiedFlowActionInputs({ inputs, actionType: "sendEmail" });

  const to = toInput.trim();
  /* A subject is one line, so that a line break can't add headers to the email. */
  const subject = subjectInput.replace(/\s+/g, " ").trim();
  /* A blank Reply-to, e.g. an optional flow input left empty, is one that wasn't given. */
  const trimmedReplyTo = replyToInput?.trim();
  const givenReplyTo = trimmedReplyTo === "" ? undefined : trimmedReplyTo;

  const invalidInput =
    validateEmailAddress(to) ??
    (givenReplyTo ? validateEmailAddress(givenReplyTo) : undefined) ??
    (!subject ? "The subject is empty." : undefined) ??
    (!body.trim() ? "The body is empty." : undefined);

  if (invalidInput) {
    return failure(StatusCode.InvalidArgument, invalidInput);
  }

  if (
    process.env.ENVIRONMENT !== "production" &&
    !to.toLowerCase().endsWith(`@${restrictedRecipientDomain}`)
  ) {
    return failure(
      StatusCode.PermissionDenied,
      `Emails can only be sent to @${restrictedRecipientDomain} addresses in this environment, so not to ${to}.`,
    );
  }

  const activity = Context.current();
  const { cancellationSignal } = activity;
  cancellationSignal.throwIfAborted();

  if (activity.info.attempt > 1) {
    return failure(
      StatusCode.Unknown,
      "The email may have been sent: an earlier attempt of this step ended without finishing. It wasn't sent again, to avoid sending it twice.",
    );
  }

  let emailTransporter: ReturnType<typeof getEmailTransporter>;

  try {
    emailTransporter = getEmailTransporter();
  } catch (error) {
    activity.log.warn(
      "Flow email transporter configuration is invalid",
      errorSummary(error),
    );
    return failure(StatusCode.FailedPrecondition, notSetUp);
  }

  if (!emailTransporter) {
    return failure(StatusCode.FailedPrecondition, notSetUp);
  }

  activity.heartbeat();
  const heartbeat = setInterval(() => activity.heartbeat(), 1_000);

  try {
    let actorId: Awaited<
      ReturnType<typeof getBaseWorkflowParams>
    >["userAuthentication"]["actorId"];
    let webId: Awaited<ReturnType<typeof getBaseWorkflowParams>>["webId"];

    try {
      const workflowId = activity.info.workflowExecution?.workflowId;
      if (!workflowId) {
        throw new Error("Send email requires a flow workflow ID");
      }

      const workflowParams = await backOff(
        async () => {
          cancellationSignal.throwIfAborted();
          return getBaseWorkflowParams({
            temporalClient: await getTemporalClient(),
            workflowId,
          });
        },
        {
          numOfAttempts: maxTries,
          startingDelay: 1_000,
          retry: () => !cancellationSignal.aborted,
        },
      );
      actorId = workflowParams.userAuthentication.actorId;
      webId = workflowParams.webId;
    } catch (error) {
      cancellationSignal.throwIfAborted();
      activity.log.warn(
        "Flow email workflow context lookup failed",
        errorSummary(error),
      );
      return failure(
        StatusCode.Unavailable,
        "The email could not be sent. Try again later.",
      );
    }

    try {
      cancellationSignal.throwIfAborted();
      const reserved = await reserveEmailSend({
        actorId,
        webId,
        to,
      });
      cancellationSignal.throwIfAborted();

      if (!reserved) {
        return failure(
          StatusCode.ResourceExhausted,
          "The hourly flow email limit has been reached. Try again later.",
        );
      }
    } catch (error) {
      cancellationSignal.throwIfAborted();
      Sentry.captureException(error);

      /* Anyone can receive in production, so the limits must hold there. Elsewhere only HASH addresses can. */
      if (process.env.ENVIRONMENT === "production") {
        activity.log.error(
          "Flow email allowance could not be reserved",
          errorSummary(error),
        );
        return failure(
          StatusCode.Unavailable,
          "The email could not be sent. Try again later.",
        );
      }

      activity.log.error(
        "Flow email allowance could not be reserved, sending without it",
        errorSummary(error),
      );
    }

    const email = {
      to,
      ...(givenReplyTo && { replyTo: givenReplyTo }),
      subject,
      text: body,
      html: plainTextToHtml(body),
    };

    try {
      const { messageId } = await backOff(
        () => {
          cancellationSignal.throwIfAborted();
          return emailTransporter.sendMail(email);
        },
        {
          numOfAttempts: maxTries,
          startingDelay: 1_000,
          retry: (error: unknown, triesMade) => {
            if (
              cancellationSignal.aborted ||
              !(error instanceof EmailSendError) ||
              error.outcome !== "unavailable" ||
              triesMade >= maxTries
            ) {
              return false;
            }

            activity.log.warn("Flow email provider is unavailable", {
              triesMade,
              maxTries,
              ...errorSummary(error.cause),
            });
            return true;
          },
        },
      );

      return {
        code: StatusCode.Ok,
        contents: [
          {
            outputs: [
              {
                outputName: "messageId",
                payload: { kind: "Text", value: messageId },
              },
            ] satisfies FlowActionStepOutput<"sendEmail">[],
          },
        ],
      };
    } catch (error) {
      cancellationSignal.throwIfAborted();
      const outcome =
        error instanceof EmailSendError ? error.outcome : "unknown";
      activity.log.warn("Flow email delivery failed", {
        outcome,
        ...errorSummary(error instanceof EmailSendError ? error.cause : error),
      });

      switch (outcome) {
        case "unavailable":
          return failure(
            StatusCode.Unavailable,
            "The email provider is unavailable. Try again later.",
          );
        case "rejected":
          return failure(
            StatusCode.FailedPrecondition,
            "The email provider rejected the message.",
          );
        case "unknown":
          return failure(
            StatusCode.Unknown,
            "The email may have been sent. Check whether it arrived before trying again.",
          );
      }
    }
  } finally {
    clearInterval(heartbeat);
  }
};
