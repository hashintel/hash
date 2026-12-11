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
  requireTls?: boolean;
  /**
   * How long a send may take before it's given up on. By default, nodemailer waits up to 2 minutes to connect and 10
   * for the server to answer.
   */
  timeout?: SendTimeout;
};

/** Codes nodemailer gives an email it didn't hand to the server: one it can't address, or can't sign in to send. */
const rejectedCodes = new Set(["EAUTH", "EENVELOPE", "ENOAUTH", "ETLS"]);

/**
 * A server that answers with an error didn't accept the email: for good with a 5xx, for now with a 4xx. Without such
 * an answer, the email wasn't sent if no connection was made or nodemailer refused it, and otherwise may have been.
 */
const getSmtpSendFailureOutcome = (error: unknown): EmailSendFailureOutcome => {
  const { code, command, responseCode } = (
    typeof error === "object" && error !== null ? error : {}
  ) as { code?: unknown; command?: unknown; responseCode?: unknown };

  if (typeof responseCode === "number" && responseCode >= 400) {
    return responseCode >= 500 ? "rejected" : "unavailable";
  }

  if (neverConnected(error) || code === "EDNS") {
    return "unavailable";
  }

  if (
    (code === "EMESSAGE" && command === "MAIL FROM") ||
    (typeof code === "string" && rejectedCodes.has(code))
  ) {
    return "rejected";
  }

  return "unknown";
};

export class SmtpEmailTransporter implements EmailTransporter {
  private nodemailerTransporter: Transporter<SMTPSentMessageInfo>;

  constructor(private config: SmtpEmailTransporterConfig) {
    const host = getRequiredEnv("SMTP_SERVER_HOST").trim();
    if (!host) {
      throw new Error("SMTP_SERVER_HOST must be non-empty");
    }

    const portSetting = getRequiredEnv("SMTP_SERVER_PORT").trim();
    const port = Number(portSetting);
    if (!/^\d+$/.test(portSetting) || port < 1 || port > 65_535) {
      throw new Error(
        "SMTP_SERVER_PORT must be an integer from 1 through 65535",
      );
    }

    const secure = port === 465;
    const allowInsecureLocal =
      process.env.NODE_ENV === "development" &&
      process.env.SMTP_ALLOW_INSECURE_LOCAL === "true" &&
      ["localhost", "127.0.0.1", "::1"].includes(host.toLowerCase());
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
      secure,
      requireTLS: config.requireTls && !secure && !allowInsecureLocal,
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
