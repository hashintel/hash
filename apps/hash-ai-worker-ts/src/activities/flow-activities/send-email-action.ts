import { Context } from "@temporalio/activity";
import { backOff } from "exponential-backoff";
import escape from "lodash/escape.js";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { validateEmailAddress } from "@local/hash-isomorphic-utils/flows/email-address";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-flow-context.js";
import { getEmailTransporter } from "./send-email-action/get-email-transporter.js";
import { getUserEmail } from "./send-email-action/get-user-email.js";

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

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const notSetUp = "This HASH instance isn't set up to send emails from flows";

const maxTries = 3;

/**
 * Runs `action` up to three times, a second and then two apart, for as long as `retryable` says its failure left the
 * email unsent, as any failure before the send does. The tries are within one attempt of the step, as only its first
 * attempt sends.
 */
const tryWhileNotSent = <Result>(
  action: () => Promise<Result>,
  retryable: (error: unknown) => boolean = () => true,
) =>
  backOff(action, {
    numOfAttempts: maxTries,
    startingDelay: 1_000,
    retry: (error: unknown, triesMade) => {
      if (!retryable(error)) {
        return false;
      }

      Context.current().log.warn(
        `Send email: try ${triesMade} of ${maxTries} didn't send the email: ${messageOf(error)}`,
      );

      return true;
    },
  });

/**
 * The body as HTML, escaped: it can come from a model or an entity, so none of it is sent as markup. Its line breaks
 * are `<br>`s, as not every email client keeps them for `white-space`.
 */
const plainTextToHtml = (text: string) =>
  escape(text).replace(/\r\n?|\n/g, "<br>");

/**
 * Sends one plain-text email to one address and returns the ID the provider gave it. Replies go to the address given,
 * or to the person who started the run.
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

  if (Context.current().info.attempt > 1) {
    return failure(
      StatusCode.Unknown,
      "The email may have been sent: an earlier attempt of this step ended without finishing. It wasn't sent again, to avoid sending it twice.",
    );
  }

  let emailTransporter: ReturnType<typeof getEmailTransporter>;

  try {
    emailTransporter = getEmailTransporter();
  } catch (error) {
    return failure(
      StatusCode.FailedPrecondition,
      `${notSetUp}: ${messageOf(error)}`,
    );
  }

  if (!emailTransporter) {
    return failure(
      StatusCode.FailedPrecondition,
      `${notSetUp}: its AI worker needs an email transporter (HASH_EMAIL_TRANSPORTER) and a sender (HASH_FLOW_EMAIL_SENDER).`,
    );
  }

  let replyTo = givenReplyTo;

  if (!replyTo) {
    try {
      const { flowTriggerEntityId, userAuthentication } =
        await tryWhileNotSent(getFlowContext);

      if (flowTriggerEntityId) {
        return failure(
          StatusCode.FailedPrecondition,
          "A scheduled run has no person who started it for replies to go to. Give the step a Reply-to address.",
        );
      }

      replyTo = await tryWhileNotSent(() =>
        getUserEmail(userAuthentication.actorId),
      );
    } catch (error) {
      return failure(
        StatusCode.Unavailable,
        `The email wasn't sent: ${messageOf(error)}`,
      );
    }
  }

  if (!replyTo) {
    return failure(
      StatusCode.FailedPrecondition,
      "The person who started the run has no email address for replies to go to. Give the step a Reply-to address.",
    );
  }

  const email = {
    to,
    replyTo,
    subject,
    text: body,
    html: plainTextToHtml(body),
  };

  try {
    const { messageId } = await tryWhileNotSent(
      () => emailTransporter.sendMail(email),
      (error) =>
        error instanceof EmailSendError && error.outcome === "unavailable",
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
    const outcome = error instanceof EmailSendError ? error.outcome : "unknown";
    const reason = messageOf(error);

    switch (outcome) {
      case "unavailable":
        return failure(
          StatusCode.Unavailable,
          `The email wasn't sent: ${reason}`,
        );
      case "rejected":
        return failure(
          StatusCode.FailedPrecondition,
          `The email wasn't sent: ${reason}`,
        );
      case "unknown":
        return failure(
          StatusCode.Unknown,
          `The email may have been sent: sending it ended without an answer (${reason}). It wasn't sent again, to avoid sending it twice.`,
        );
    }
  }
};
