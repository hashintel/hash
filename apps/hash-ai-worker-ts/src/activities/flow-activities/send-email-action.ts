import { ApplicationFailure } from "@temporalio/common";

import { EmailSendError } from "@local/hash-backend-utils/email";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { validateEmailAddress } from "@local/hash-isomorphic-utils/flows/email-address";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-flow-context.js";
import {
  emailNotSentFailureType,
  getEarlierAttempt,
} from "./send-email-action/get-earlier-attempt.js";
import { getEmailTransporter } from "./send-email-action/get-email-transporter.js";
import { getUserEmail } from "./send-email-action/get-user-email.js";

import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type { Status } from "@local/status";

/**
 * The only domain emails can be sent to outside production, where flows are still being tried out by HASH's own team.
 * Every environment but one that says it is production is restricted, so that a deployment that doesn't say which it
 * is can't email anyone else.
 */
const restrictedRecipientDomain = "hash.ai";

const failure = (code: StatusCode, message: string): Status<never> => ({
  code,
  message,
  contents: [],
});

const maxFailureMessageLength = 500;

/**
 * Thrown by an attempt that didn't send the email, for Temporal to start another: `getEarlierAttempt` tells the next
 * attempt by its type that it can send.
 *
 * Temporal only keeps how an attempt failed for the next one to read if the failure is small (4 KB by default), and
 * otherwise replaces it with one that has no type. So the failure has a short message, and neither a stack trace nor
 * the error that caused it.
 */
const emailNotSent = (error: unknown) => {
  const notSent = ApplicationFailure.create({
    type: emailNotSentFailureType,
    message:
      `The email wasn't sent: ${error instanceof Error ? error.message : String(error)}`.slice(
        0,
        maxFailureMessageLength,
      ),
  });

  notSent.stack = undefined;

  return notSent;
};

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/**
 * The HTML alternative to a plain-text body: the same text, escaped so that none of it is read as markup, with its
 * line breaks kept. The body can come from a model or an entity, so it's never sent as HTML.
 */
const plainTextToHtml = (text: string) =>
  `<div style="white-space: pre-wrap">${escapeHtml(text)}</div>`;

/**
 * Sends one plain-text email to one address, from the worker's sender, and returns the ID the provider gave it.
 * Replies go to the address given, or to the person who started the run. A run a schedule started has no such person,
 * so it needs the address.
 *
 * SES can't tell an email it is sent again from a new one, so the step never sends an email that may already have been
 * sent:
 * - An attempt that didn't send it, because the provider was unreachable or throttling, or the step couldn't get as
 *   far as sending, throws for Temporal to start another.
 * - An email the provider refused fails the step, as sending it again would fail the same way.
 * - A send that ended without an answer, or an earlier attempt that ended without saying whether it sent, fails the
 *   step saying the email may have been sent.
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

  const earlierAttempt = await getEarlierAttempt();

  if (earlierAttempt.outcome === "unknown") {
    return failure(
      StatusCode.Unknown,
      `The email may have been sent: an earlier attempt of this step ended without saying whether it sent it (${earlierAttempt.reason}). It wasn't sent again, to avoid sending it twice.`,
    );
  }

  let emailTransporter: ReturnType<typeof getEmailTransporter>;
  let replyTo = givenReplyTo;

  /* Nothing is sent before the transporter is called, so another attempt can't send the email twice. */
  try {
    emailTransporter = getEmailTransporter();

    if (emailTransporter && !replyTo) {
      const { flowTriggerEntityId, userAuthentication } =
        await getFlowContext();

      if (flowTriggerEntityId) {
        return failure(
          StatusCode.FailedPrecondition,
          "A scheduled run has no person who started it for replies to go to. Give the step a Reply-to address.",
        );
      }

      replyTo = await getUserEmail(userAuthentication.actorId);
    }
  } catch (error) {
    throw emailNotSent(error);
  }

  if (!emailTransporter) {
    return failure(
      StatusCode.FailedPrecondition,
      "This HASH instance isn't set up to send emails from flows: its AI worker has no email transporter (HASH_EMAIL_TRANSPORTER).",
    );
  }

  if (!replyTo) {
    return failure(
      StatusCode.FailedPrecondition,
      "The person who started the run has no email address for replies to go to. Give the step a Reply-to address.",
    );
  }

  try {
    const { messageId } = await emailTransporter.sendMail({
      to,
      replyTo,
      subject,
      text: body,
      html: plainTextToHtml(body),
    });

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
    const reason = error instanceof Error ? error.message : String(error);

    switch (outcome) {
      case "unavailable":
        throw emailNotSent(error);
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
