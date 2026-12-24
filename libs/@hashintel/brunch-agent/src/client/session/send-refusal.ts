/**
 * Why a server did not confirm a send: `not-admitted` when the failure shows
 * the message never reached the conversation, `unconfirmed` when it may have.
 */
export type SendRefusalReason = "not-admitted" | "unconfirmed";

/** What a conversation backend's `submit` rejects with when a send was not confirmed. */
export class ConversationSendRefusal extends Error {
  public readonly reason: SendRefusalReason;

  public constructor(
    reason: SendRefusalReason,
    options?: { readonly cause?: unknown },
  ) {
    super(
      reason === "not-admitted"
        ? "The message was not sent."
        : "The message may not have been sent.",
      options,
    );
    this.name = "ConversationSendRefusal";
    this.reason = reason;
  }
}

/**
 * The refusal a failed submit means. Anything but a typed refusal leaves it
 * unknown whether the message arrived, so it counts as unconfirmed.
 */
export const sendRefusalReasonOf = (error: unknown): SendRefusalReason =>
  error instanceof ConversationSendRefusal ? error.reason : "unconfirmed";
