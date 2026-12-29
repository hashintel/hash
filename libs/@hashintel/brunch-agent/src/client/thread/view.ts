import type { PetrinautAiMessage } from "../hosts/petrinaut/chat-message";
import type {
  MessageStatus,
  ThreadAssistantMessage,
  ThreadSystemMessage,
  ThreadUserMessage,
  ThreadUserMessagePart,
  ToolApprovalOptionKind,
  ToolCallMessagePart,
} from "@assistant-ui/react";

export type ViewMessagePart = PetrinautAiMessage["parts"][number];

/**
 * The parts a user message may carry: the AI SDK's parts whose type
 * assistant-ui also takes on a user message (text and file; the AI SDK has no
 * image or audio part), and data parts, which become its `data` part.
 * assistant-ui throws on a reasoning, source or tool part in a user message.
 */
export type ViewUserPart = Extract<
  ViewMessagePart,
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
 * `ThreadView.calls` gives, not from here.
 */
export type ViewMessageStatus =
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
type ViewMessageMetadata = Omit<
  NonNullable<PetrinautAiMessage["metadata"]>,
  "stopped" | "failed"
>;

/**
 * The AI SDK message's `id` and `metadata`. For this page's own send, `id` is
 * the page's id for the life of the source.
 */
type ViewMessageBase = Readonly<Pick<PetrinautAiMessage, "id">> & {
  readonly metadata?: ViewMessageMetadata;
};

export type ViewUserMessage = ViewMessageBase & {
  readonly role: ThreadUserMessage["role"];
  readonly parts: readonly ViewUserPart[];
  /**
   * Set while the record does not show this page's send yet: `sending` until
   * it does, `unconfirmed` once its admission is lost and a retry is offered.
   */
  readonly sendState?: "sending" | "unconfirmed";
};

export type ViewAssistantMessage = ViewMessageBase & {
  readonly role: ThreadAssistantMessage["role"];
  /** Live tool input is already laid in as a tool part in its `input-streaming` state. */
  readonly parts: readonly ViewMessagePart[];
  readonly status: ViewMessageStatus;
};

/**
 * A note the host adds to the transcript, as the AI SDK's `UIMessage` with
 * `role: "system"`: no status and no send state.
 */
export type ViewSystemMessage = ViewMessageBase & {
  readonly role: ThreadSystemMessage["role"];
  readonly parts: readonly ViewMessagePart[];
};

export type ViewMessage =
  | ViewUserMessage
  | ViewAssistantMessage
  | ViewSystemMessage;

/** The answers Brunch offers: assistant-ui's kinds without a standing refusal. */
export type ApprovalOptionKind = Exclude<
  ToolApprovalOptionKind,
  "reject-always"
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
export type ViewCall =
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

export type ThreadView = {
  readonly messages: readonly ViewMessage[];
  /** A submission is in flight or running, including a send not yet admitted. */
  readonly isRunning: boolean;
  /** A Stop has been asked for and the record has not shown its submission settle. */
  readonly stopPending: boolean;
  /** A reply is running and this page may stop it. */
  readonly mayStop: boolean;
  /** Browser calls by `toolCallId`. A tool call absent here has no browser status. */
  readonly calls: Readonly<Record<string, ViewCall>>;
  /**
   * Whether the observation can't keep the thread current. With a record to
   * show: `reconnecting` while it reconnects, `failed` once it has failed.
   * With none received: `connecting` while it tries again, `unreceived` once
   * it has failed and a message this page sent waits for it. Otherwise `false`.
   */
  readonly outOfDate:
    | false
    | "reconnecting"
    | "failed"
    | "connecting"
    | "unreceived";
  /**
   * The last operational failure to show, until dismissed or superseded. A
   * source keeps the same object while it is the same failure, and gives a new
   * object for a new failure, even one with the same message.
   */
  readonly notice: { readonly message: string } | undefined;
};

export type ThreadActions = {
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
  /** Follows the conversation again after it failed (`outOfDate`); sends nothing. */
  readonly reconnect: () => void;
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
export type ThreadSource = {
  readonly subscribe: (listener: () => void) => () => void;
  /** Returns the same object until something changes, as `useSyncExternalStore` requires. */
  readonly getView: () => ThreadView;
  readonly actions: ThreadActions;
};
