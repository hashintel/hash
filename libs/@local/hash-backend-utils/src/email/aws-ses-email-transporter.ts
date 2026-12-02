import {
  SendEmailCommand,
  SESv2Client,
  SESv2ServiceException,
} from "@aws-sdk/client-sesv2";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { convert } from "html-to-text";
import nodemailer from "nodemailer";

import { EmailSendError, neverConnected } from "./shared/email-transporter.js";

import type {
  EmailSendFailureOutcome,
  EmailTransporter,
  EmailTransporterSendMailOptions,
  SendTimeout,
} from "./shared/email-transporter.js";
import type { SESSentMessageInfo, Transporter } from "nodemailer";

export type AwsSesEmailTransporterConfig = {
  from: string;
  region: string;
  subjectPrefix?: string;
  /**
   * For a caller that decides itself whether a failed send is tried again: each send is one request to SES, given up
   * on after this long. SES can't tell a request it is sent again from a new email, so the AWS SDK trying again after
   * a timeout can send an email twice.
   *
   * By default, the AWS SDK tries a request up to three times, with no timeout.
   */
  singleAttempt?: SendTimeout;
};

/**
 * What became of an email whose send threw `error`.
 *
 * SES answering that the request is at fault means it didn't accept the email. Anything else leaves that unknown: SES
 * failing while handling the request, or no answer at all, unless the request was never made.
 */
const getSesSendFailureOutcome = (error: unknown): EmailSendFailureOutcome => {
  if (error instanceof SESv2ServiceException) {
    if (error.$fault !== "client") {
      return "unknown";
    }

    return error.$metadata.httpStatusCode === 429 ? "unavailable" : "rejected";
  }

  /* Credentials are resolved before a request is signed and sent. */
  if (
    neverConnected(error) ||
    (error instanceof Error && error.name === "CredentialsProviderError")
  ) {
    return "unavailable";
  }

  return "unknown";
};

export class AwsSesEmailTransporter implements EmailTransporter {
  private nodemailerTransporter: Transporter<SESSentMessageInfo>;
  private ses: SESv2Client;

  constructor(private config: AwsSesEmailTransporterConfig) {
    const { singleAttempt } = config;

    this.ses = new SESv2Client({
      apiVersion: "2010-12-01",
      region: config.region,
      credentialDefaultProvider: defaultProvider,
      ...(singleAttempt
        ? {
            maxAttempts: 1,
            requestHandler: {
              connectionTimeout: singleAttempt.connectionTimeoutMs,
              requestTimeout: singleAttempt.responseTimeoutMs,
              throwOnRequestTimeout: true,
            },
          }
        : {}),
    });
    this.nodemailerTransporter = nodemailer.createTransport({
      SES: { sesClient: this.ses, SendEmailCommand },
    });
  }

  async sendMail({
    to,
    subject,
    html,
    text,
    from,
    replyTo,
  }: EmailTransporterSendMailOptions) {
    try {
      const { response } = await this.nodemailerTransporter.sendMail({
        from: from ?? this.config.from,
        to,
        replyTo,
        subject: `${this.config.subjectPrefix ?? ""}${subject}`,
        text: text ?? convert(html),
        html,
      });

      /* The ID SES gave the email. `messageId` is the Message-ID header nodemailer builds from it. */
      return { messageId: response };
    } catch (error) {
      throw new EmailSendError(getSesSendFailureOutcome(error), error);
    }
  }
}
