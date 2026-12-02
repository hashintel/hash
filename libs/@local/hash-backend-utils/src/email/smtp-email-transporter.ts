import { convert } from "html-to-text";
import nodemailer from "nodemailer";

import { getRequiredEnv } from "../environment.js";
import { EmailSendError, neverConnected } from "./shared/email-transporter.js";

import type {
  EmailSendFailureOutcome,
  EmailTransporter,
  EmailTransporterSendMailOptions,
  SendTimeout,
} from "./shared/email-transporter.js";
import type { SMTPSentMessageInfo, Transporter } from "nodemailer";

export type SmtpEmailTransporterConfig = {
  from: string;
  subjectPrefix?: string;
  /**
   * How long a send may take before it's given up on. By default, nodemailer waits up to 2 minutes to connect and 10
   * for the server to answer.
   */
  timeout?: SendTimeout;
};

/** Codes nodemailer gives an email it didn't hand to the server: one it can't address, or can't sign in to send. */
const rejectedCodes = new Set(["EAUTH", "EENVELOPE", "ENOAUTH"]);

/**
 * What became of an email whose send threw `error`.
 *
 * A server that answers with an error didn't accept the email: for good with a 5xx, for now with a 4xx. Without such
 * an answer, the email wasn't sent if no connection was made or nodemailer refused it, and otherwise may have been: a
 * connection can drop once the server has the message.
 */
const getSmtpSendFailureOutcome = (error: unknown): EmailSendFailureOutcome => {
  const { code, responseCode } = (
    typeof error === "object" && error !== null ? error : {}
  ) as { code?: unknown; responseCode?: unknown };

  if (typeof responseCode === "number" && responseCode >= 400) {
    return responseCode >= 500 ? "rejected" : "unavailable";
  }

  if (neverConnected(error) || code === "EDNS") {
    return "unavailable";
  }

  return typeof code === "string" && rejectedCodes.has(code)
    ? "rejected"
    : "unknown";
};

export class SmtpEmailTransporter implements EmailTransporter {
  private nodemailerTransporter: Transporter<SMTPSentMessageInfo>;

  constructor(private config: SmtpEmailTransporterConfig) {
    const host = getRequiredEnv("SMTP_SERVER_HOST");
    const port = parseInt(getRequiredEnv("SMTP_SERVER_PORT"), 10);
    const username = process.env.SMTP_SERVER_USERNAME;
    const password = username
      ? getRequiredEnv("SMTP_SERVER_PASSWORD")
      : process.env.SMTP_SERVER_PASSWORD;

    this.nodemailerTransporter = nodemailer.createTransport({
      host,
      port,
      ...(username && password
        ? {
            auth: {
              type: "login",
              user: username,
              pass: password,
            },
          }
        : {}),
      secure: port === 465,
      ...(config.timeout
        ? {
            connectionTimeout: config.timeout.connectionTimeoutMs,
            greetingTimeout: config.timeout.connectionTimeoutMs,
            socketTimeout: config.timeout.responseTimeoutMs,
          }
        : {}),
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
      /* An SMTP server gives an email no ID of its own, so this is the Message-ID header nodemailer gave it. */
      const { messageId } = await this.nodemailerTransporter.sendMail({
        from: from ?? this.config.from,
        to,
        replyTo,
        subject: `${this.config.subjectPrefix ?? ""}${subject}`,
        text: text ?? convert(html),
        html,
      });

      return { messageId };
    } catch (error) {
      throw new EmailSendError(getSmtpSendFailureOutcome(error), error);
    }
  }
}
