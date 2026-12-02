import path from "node:path";

import { getAwsRegion } from "./aws-config.js";
import { AwsSesEmailTransporter } from "./email/aws-ses-email-transporter.js";
import { DummyEmailTransporter } from "./email/dummy-email-transporter.js";
import { SmtpEmailTransporter } from "./email/smtp-email-transporter.js";
import { getRequiredEnv, monorepoRootDir } from "./environment.js";

import type {
  EmailTransporter,
  SendTimeout,
} from "./email/shared/email-transporter.js";
import type { Logger } from "./logger.js";

export { AwsSesEmailTransporter } from "./email/aws-ses-email-transporter.js";
export type {
  EmailSendFailureOutcome,
  EmailTransporter,
  EmailTransporterSendMailOptions,
  SentEmail,
} from "./email/shared/email-transporter.js";
export { EmailSendError } from "./email/shared/email-transporter.js";

export type CreateEmailTransporterParams = {
  logger: Pick<Logger, "error">;
  /**
   * The sender of an email that doesn't name one. By default, `SYSTEM_EMAIL_SENDER_NAME <SYSTEM_EMAIL_ADDRESS>`, both
   * of which the `aws` and `smtp` transporters then need.
   */
  from?: string;
  /** Put before the subject of every email. */
  subjectPrefix?: string;
  /**
   * Where the `dummy` transporter writes the emails it's given, relative to the monorepo root. It empties the file
   * when it starts, so each service that creates a transporter needs a file of its own.
   */
  dummyFilePath?: string;
  /**
   * For a caller that decides itself whether a failed send is tried again (see `EmailSendError`): the transporter
   * tries each send once, and gives up on it after this long.
   */
  singleAttempt?: SendTimeout;
};

/**
 * Creates the transporter `HASH_EMAIL_TRANSPORTER` names: `aws` sends through SES with the AWS credentials of the
 * environment, `smtp` through the server `SMTP_SERVER_HOST` and `SMTP_SERVER_PORT` name, and `dummy` sends nothing,
 * and logs each email instead.
 *
 * @returns `null` if `HASH_EMAIL_TRANSPORTER` names none of them, so no email can be sent.
 */
export const createEmailTransporter = ({
  logger,
  from,
  subjectPrefix,
  dummyFilePath,
  singleAttempt,
}: CreateEmailTransporterParams): EmailTransporter | null => {
  const transporterType = process.env.HASH_EMAIL_TRANSPORTER;

  if (transporterType === "dummy") {
    return new DummyEmailTransporter({
      logger,
      filePath: dummyFilePath
        ? path.resolve(monorepoRootDir, dummyFilePath)
        : undefined,
      from,
    });
  }

  const getFrom = () =>
    from ??
    `${getRequiredEnv("SYSTEM_EMAIL_SENDER_NAME")} <${getRequiredEnv(
      "SYSTEM_EMAIL_ADDRESS",
    )}>`;

  if (transporterType === "aws") {
    return new AwsSesEmailTransporter({
      from: getFrom(),
      region: getAwsRegion(),
      subjectPrefix,
      singleAttempt,
    });
  }

  if (transporterType === "smtp") {
    return new SmtpEmailTransporter({
      from: getFrom(),
      subjectPrefix,
      timeout: singleAttempt,
    });
  }

  return null;
};
