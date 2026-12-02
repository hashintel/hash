export type EmailTransporterSendMailOptions = {
  to: string;
  subject: string;
  html: string;
  /** The plain-text alternative to `html`. Converted from `html` if not given. */
  text?: string;
  /** The sender, in place of the transporter's own. */
  from?: string;
  replyTo?: string;
};

export type SentEmail = {
  /** The ID the email provider gave the email. */
  messageId: string;
};

export type EmailTransporter = {
  /**
   * Sends one email.
   *
   * @throws {EmailSendError} if the email wasn't sent, or may not have been.
   */
  sendMail(options: EmailTransporterSendMailOptions): Promise<SentEmail>;
};

/**
 * What became of an email whose send failed:
 * - `rejected`: it wasn't sent, and sending the same email again would fail the same way.
 * - `unavailable`: it wasn't sent, and sending it again later may work, e.g. the provider is throttling.
 * - `unknown`: the provider may have accepted it, e.g. the connection dropped after the request was written. Sending
 *   it again may send it twice.
 */
export type EmailSendFailureOutcome = "rejected" | "unavailable" | "unknown";

export class EmailSendError extends Error {
  override name = "EmailSendError";

  readonly outcome: EmailSendFailureOutcome;

  constructor(outcome: EmailSendFailureOutcome, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.outcome = outcome;
  }
}

/** Codes Node.js gives a connection that was never made, so nothing was written to the provider. */
const neverConnectedCodes = new Set(["EAI_AGAIN", "ECONNREFUSED", "ENOTFOUND"]);

/** Whether `error` says no connection to the provider was made. `originalCode` is the code nodemailer replaced. */
export const neverConnected = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  ["code", "originalCode"].some((key) =>
    neverConnectedCodes.has(String((error as Record<string, unknown>)[key])),
  );

/** How long a send may take, for a transporter that gives up on a send that takes longer. */
export type SendTimeout = {
  /** How long connecting to the provider may take. */
  connectionTimeoutMs: number;
  /** How long the provider may take to answer, once connected. */
  responseTimeoutMs: number;
};
