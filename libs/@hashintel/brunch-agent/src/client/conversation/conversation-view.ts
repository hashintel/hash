import type {
  PetrinautAiMessage,
  PetrinautAiMessageMetadata,
} from "../../ui/chat/ai-assistant-panel/types";

/** One part of a display message: the AI SDK's part types, as Brunch's chat types them. */
export type ConversationMessagePart = PetrinautAiMessage["parts"][number];

/**
 * How an assistant message stands, and the one place its ending is held.
 * Named after assistant-ui's `MessageStatus`, narrowed to the endings Brunch
 * has: a stopped message is `incomplete` with
 * `cancelled`, a failed one `incomplete` with `error`, and a completed one that
 * produced no reply carries `noReply`. A call awaiting consent is read from
 * `ConversationView.calls`, not from here.
 */
export type ConversationMessageStatus =
  | { readonly type: "running" }
  | { readonly type: "complete"; readonly noReply?: true }
  | { readonly type: "incomplete"; readonly reason: "cancelled" | "error" };

/**
 * Brunch's message metadata without its endings: an assistant message's
 * `status` alone says whether it was stopped or failed.
 */
export type ConversationMessageMetadata = Omit<
  PetrinautAiMessageMetadata,
  "stopped" | "failed"
>;

type ConversationMessageBase = {
  /** For this page's own send, the page's id for the life of the source. */
  readonly id: string;
  /** Live tool input is already laid in as a tool part in its `input-streaming` state. */
  readonly parts: readonly ConversationMessagePart[];
  readonly metadata?: ConversationMessageMetadata;
};

export type ConversationUserMessage = ConversationMessageBase & {
  readonly role: "user";
  /**
   * Set while the record does not show this page's send yet: `sending` until
   * it does, `unconfirmed` once its admission is lost and a retry is offered.
   */
  readonly sendState?: "sending" | "unconfirmed";
};

export type ConversationAssistantMessage = ConversationMessageBase & {
  readonly role: "assistant";
  readonly status: ConversationMessageStatus;
};

/** A display message: the AI SDK's parts in an envelope that adds what `UIMessage` lacks. */
export type ConversationMessage =
  | ConversationUserMessage
  | ConversationAssistantMessage;

/** The answers to a call awaiting consent, by assistant-ui's `ToolApprovalOptionKind`. */
export type ApprovalOptionKind = "allow-once" | "allow-always" | "reject-once";

/**
 * A browser call's status as this page knows it (record 4.2), or
 * `held-elsewhere` for an issued call of a submission this page did not start.
 */
export type CallStatus =
  | "waiting"
  | "awaiting-consent"
  | "running"
  | "done"
  | "failed"
  | "ended"
  | "held-elsewhere";

/** A browser call's display entry. */
export type ConversationCall =
  | {
      readonly status: "awaiting-consent";
      /**
       * The answers the producer offers. `allow-always` is present only where
       * the approval coordinator's policy allows it for this tool.
       */
      readonly approval: { readonly options: readonly ApprovalOptionKind[] };
    }
  | { readonly status: Exclude<CallStatus, "awaiting-consent"> };

export type ConversationView = {
  readonly messages: readonly ConversationMessage[];
  /** A submission is in flight or running, including a send not yet admitted. */
  readonly isRunning: boolean;
  /** A Stop has been asked for and the record has not shown its submission settle. */
  readonly stopPending: boolean;
  /** A submission is running and this page started it. */
  readonly mayStop: boolean;
  /** Browser calls by `toolCallId`. A tool call absent here has no browser status. */
  readonly calls: Readonly<Record<string, ConversationCall>>;
  /** The observation is reconnecting and shows the last record it had. */
  readonly outOfDate: boolean;
  /** The last operational failure to show, until dismissed or superseded. */
  readonly notice:
    | { readonly source: string; readonly message: string }
    | undefined;
};

export type ConversationActions = {
  /** Named after the AI SDK's `sendMessage({ text })`. */
  readonly send: (message: { readonly text: string }) => void;
  readonly stop: () => void;
  readonly respondToApproval: (response: {
    readonly toolCallId: string;
    readonly kind: ApprovalOptionKind;
  }) => void;
  /** Sends an `unconfirmed` message again. */
  readonly retrySend: (messageId: string) => void;
  readonly dismissNotice: () => void;
};

/** What produces a view and takes its actions: the bridge, a scripted source, the model's store. */
export type ConversationSource = {
  readonly subscribe: (listener: () => void) => () => void;
  /** Returns the same object until something changes, as `useSyncExternalStore` requires. */
  readonly getView: () => ConversationView;
  readonly actions: ConversationActions;
};
