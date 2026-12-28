import type { PetrinautAiMessage } from "../../ui/chat/ai-assistant-panel/types";
import type {
  MessageStatus,
  ThreadAssistantMessage,
  ThreadSystemMessage,
  ThreadUserMessage,
  ThreadUserMessagePart,
  ToolApprovalOptionKind,
  ToolCallMessagePart,
} from "@assistant-ui/react";

export type ConversationMessagePart = PetrinautAiMessage["parts"][number];

/**
 * The parts a user message may carry: the AI SDK's parts whose type
 * assistant-ui also takes on a user message (text and file; the AI SDK has no
 * image or audio part), and data parts, which become its `data` part.
 * assistant-ui throws on a reasoning, source or tool part in a user message.
 */
export type ConversationUserMessagePart = Extract<
  ConversationMessagePart,
  { type: ThreadUserMessagePart["type"] | `data-${string}` }
>;

type IncompleteMessageStatus = Extract<MessageStatus, { type: "incomplete" }>;

/**
 * How an assistant message stands, and the one place its ending is held.
 * Named after assistant-ui's `MessageStatus`, narrowed to the endings Brunch
 * has: a stopped message is `incomplete` with
 * `cancelled`, a failed one `incomplete` with `error`, and a completed one that
 * produced no reply carries `noReply`. Whether it requires action is read from
 * its tool parts' approvals, the part's own or one its call's entry in
 * `ConversationView.calls` gives, not from here.
 */
export type ConversationMessageStatus =
  | Extract<MessageStatus, { type: "running" }>
  | (Omit<Extract<MessageStatus, { type: "complete" }>, "reason"> & {
      readonly noReply?: true;
    })
  | (Omit<IncompleteMessageStatus, "reason" | "error"> & {
      readonly reason: Extract<
        IncompleteMessageStatus["reason"],
        "cancelled" | "error"
      >;
    });

/** An assistant message's `status` alone says whether it was stopped or failed. */
export type ConversationMessageMetadata = Omit<
  NonNullable<PetrinautAiMessage["metadata"]>,
  "stopped" | "failed"
>;

/**
 * The AI SDK message's `id` and `metadata`. For this page's own send, `id` is
 * the page's id for the life of the source.
 */
type ConversationMessageBase = Readonly<Pick<PetrinautAiMessage, "id">> & {
  readonly metadata?: ConversationMessageMetadata;
};

export type ConversationUserMessage = ConversationMessageBase & {
  readonly role: ThreadUserMessage["role"];
  readonly parts: readonly ConversationUserMessagePart[];
  /**
   * Set while the record does not show this page's send yet: `sending` until
   * it does, `unconfirmed` once its admission is lost and a retry is offered.
   */
  readonly sendState?: "sending" | "unconfirmed";
};

export type ConversationAssistantMessage = ConversationMessageBase & {
  readonly role: ThreadAssistantMessage["role"];
  /** Live tool input is already laid in as a tool part in its `input-streaming` state. */
  readonly parts: readonly ConversationMessagePart[];
  readonly status: ConversationMessageStatus;
};

/**
 * A note the host adds to the transcript, as the AI SDK's `UIMessage` with
 * `role: "system"`: no status and no send state.
 */
export type ConversationSystemMessage = ConversationMessageBase & {
  readonly role: ThreadSystemMessage["role"];
  readonly parts: readonly ConversationMessagePart[];
};

export type ConversationMessage =
  | ConversationUserMessage
  | ConversationAssistantMessage
  | ConversationSystemMessage;

/** The answers Brunch offers: assistant-ui's kinds without a standing refusal. */
export type ApprovalOptionKind = Exclude<
  ToolApprovalOptionKind,
  "reject-always"
>;

/** The answers that give no standing consent, which is all a save may offer. */
export type OneTimeApprovalOptionKind = Exclude<
  ApprovalOptionKind,
  "allow-always"
>;

/**
 * A browser call's status as this page knows it, or `held-elsewhere` for an
 * issued call of a submission this page did not start.
 */
export type CallStatus =
  | "waiting"
  | "awaiting-consent"
  | "running"
  | "done"
  | "failed"
  | "ended"
  | "held-elsewhere";

/**
 * A browser call's entry. Consent for a browser call is held on this page, so
 * its approval comes from here, not from the call's AI SDK part: pending while
 * it awaits consent, and settled where an entry no longer awaiting it carries
 * `approved`, whether the person allowed or refused the call. An entry
 * without `approved` says nothing about consent.
 */
export type ConversationCall =
  | {
      readonly status: "awaiting-consent";
      /**
       * The answers the producer offers. `allow-always` is present only where
       * the approval coordinator's policy allows it for this tool.
       */
      readonly approval: { readonly options: readonly ApprovalOptionKind[] };
    }
  | ({ readonly status: Exclude<CallStatus, "awaiting-consent"> } & Readonly<
      Pick<NonNullable<ToolCallMessagePart["approval"]>, "approved">
    >);

export type ConversationView = {
  readonly messages: readonly ConversationMessage[];
  /** A submission is in flight or running, including a send not yet admitted. */
  readonly isRunning: boolean;
  /** A Stop has been asked for and the record has not shown its submission settle. */
  readonly stopPending: boolean;
  /** A reply is running and this page may stop it. */
  readonly mayStop: boolean;
  /** Browser calls by `toolCallId`. A tool call absent here has no browser status. */
  readonly calls: Readonly<Record<string, ConversationCall>>;
  /** The observation is reconnecting and shows the last record it had. */
  readonly outOfDate: boolean;
  /**
   * The last operational failure to show, until dismissed or superseded. A
   * source keeps the same object while it is the same failure, and gives a new
   * object for a new failure, even one with the same message.
   */
  readonly notice:
    | { readonly source: string; readonly message: string }
    | undefined;
};

export type ConversationActions = {
  /**
   * A source refuses a send while a reply runs, since the runtime's own check
   * reads a snapshot that can lag.
   */
  readonly send: (message: { readonly text: string }) => void;
  readonly stop: () => void;
  readonly respondToApproval: (response: {
    readonly toolCallId: string;
    readonly kind: ApprovalOptionKind;
  }) => void;
  /**
   * Sends an `unconfirmed` message again. Whether it may do so while a reply
   * runs is the source's to decide.
   */
  readonly retrySend: (messageId: string) => void;
  readonly dismissNotice: () => void;
};

/**
 * What produces a view and takes its actions. A source publishes immutable
 * snapshots. From one snapshot to the next it keeps the same object for a
 * message, and for a call's entry, that has not changed, and replaces the
 * object for one that has: the provider converts a message again only when
 * its object or one of its calls' entries changes, comparing by reference. A provider's `source`
 * stays the same object for the provider's life; mount a new provider for a
 * new source.
 */
export type ConversationSource = {
  readonly subscribe: (listener: () => void) => () => void;
  /** Returns the same object until something changes, as `useSyncExternalStore` requires. */
  readonly getView: () => ConversationView;
  readonly actions: ConversationActions;
};
