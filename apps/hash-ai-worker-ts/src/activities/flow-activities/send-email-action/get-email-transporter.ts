import { createEmailTransporter } from "@local/hash-backend-utils/email";

import { logger } from "../../../shared/logger.js";

import type { EmailTransporter } from "@local/hash-backend-utils/email";

/** Well within the 5 minutes an attempt has, so a send that hangs fails the attempt itself, not Temporal's timeout. */
const sendTimeout = { connectionTimeoutMs: 10_000, responseTimeoutMs: 60_000 };

let emailTransporter: EmailTransporter | null | undefined;

/**
 * The worker's email transporter, created on first use so that a worker without email settings still starts. Flow
 * emails are from `HASH_FLOW_EMAIL_SENDER`.
 *
 * - `dummy` sends nothing, so a deployment ignores it rather than report emails as sent. It has a sender of its own.
 * - `aws` and `smtp` need the sender: without one, the shared transporter looks for the API's `SYSTEM_EMAIL_*` settings.
 *
 * @returns `null` if `HASH_EMAIL_TRANSPORTER` names no transporter the worker can use, or a sender is missing.
 */
export const getEmailTransporter = (): EmailTransporter | null => {
  if (emailTransporter === undefined) {
    /* A blank sender is one that isn't set, so the dummy transporter keeps its own. */
    const trimmedSender = process.env.HASH_FLOW_EMAIL_SENDER?.trim();
    const sender = trimmedSender === "" ? undefined : trimmedSender;

    const canSend =
      process.env.HASH_EMAIL_TRANSPORTER === "dummy"
        ? process.env.NODE_ENV === "development" ||
          process.env.NODE_ENV === "test"
        : !!sender;

    emailTransporter = canSend
      ? createEmailTransporter({
          logger,
          from: sender,
          dummyFilePath:
            "var/ai-worker/dummy-email-transporter/email-dumps.yml",
          singleAttempt: sendTimeout,
          smtpRequireTls: true,
        })
      : null;
  }

  return emailTransporter;
};
