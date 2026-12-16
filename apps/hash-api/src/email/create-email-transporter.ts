import {
  createEmailTransporter as createSendingEmailTransporter,
  EmailSendError,
} from "@local/hash-backend-utils/email";

import {
  isDevEnv,
  isProdEnv,
  isStagingEnv,
  isTestEnv,
} from "../lib/env-config";
import { logger } from "../logger";

import type { EmailTransporterSendMailOptions } from "@local/hash-backend-utils/email";

/**
 * Sends the API's own emails, such as invitations. A send that fails is logged rather than thrown, so that it doesn't
 * fail the request it is part of.
 */
export type EmailTransporter = {
  sendMail(
    options: Pick<EmailTransporterSendMailOptions, "to" | "subject" | "html">,
  ): Promise<void>;
};

export const createEmailTransporter = (): EmailTransporter => {
  if (
    process.env.HASH_EMAIL_TRANSPORTER === "dummy" &&
    !(isDevEnv || isTestEnv)
  ) {
    logger.error(
      "HASH_EMAIL_TRANSPORTER is set to dummy, but application is running in production mode.",
    );
  }

  const transporter = createSendingEmailTransporter({
    logger,
    subjectPrefix: isProdEnv
      ? undefined
      : isStagingEnv
        ? "[STAGING SITE] "
        : "[DEV SITE] ",
    dummyFilePath: process.env.DUMMY_EMAIL_TRANSPORTER_FILE_PATH,
  });

  if (!transporter) {
    return {
      sendMail: (mail) => {
        logger.info(`Tried to send mail to ${mail.to}`, { html: mail.html });
        return Promise.resolve();
      },
    };
  }

  return {
    sendMail: (mail) =>
      transporter.sendMail(mail).then(
        () => undefined,
        (error: unknown) => {
          /* The provider's own error, as was logged before the transporters said what became of the email. */
          logger.error(
            "Error sending email",
            error instanceof EmailSendError
              ? { error: error.cause, outcome: error.outcome }
              : { error },
          );
        },
      ),
  };
};
