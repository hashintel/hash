/**
 * The panel's controller state as a `ConversationSource`: the bridge between
 * `usePanelConversation` and the conversation runtime. The hook gathers what
 * the view shows on each render; this module shapes it, keeps every message,
 * call entry and view whose content did not change, and builds the actions.
 * `getView` is stable only while the host's display projection
 * (`mapMessagesForDisplay`) keeps the references of messages it leaves alone.
 */

import {
  getToolName,
  isDataUIPart,
  isFileUIPart,
  isTextUIPart,
  isToolUIPart,
} from "ai";

import type {
  ApprovalOptionKind,
  ConversationActions,
  ConversationCall,
  ConversationMessage,
  ConversationMessagePart,
  ConversationMessageStatus,
  ConversationSource,
  ConversationUserMessage,
  ConversationUserMessagePart,
  ConversationView,
} from "../../../../client/conversation/conversation-view";
import type { BrunchMutationApprovalCoordinator } from "../../../tools/brunch-mutation-approval";
import type { approvalOptionsFor } from "../../../tools/brunch-mutation-approval/approval-policy";
import type { PetrinautAiMessage } from "../types";

type ConversationNotice = ConversationView["notice"];

/** What the approval gate tells the view about the calls it holds. */
type BridgeApprovals = Readonly<
  Pick<BrunchMutationApprovalCoordinator, "approvalState" | "refusedByPerson">
> & {
  readonly pending: ReturnType<
    BrunchMutationApprovalCoordinator["getPendingSnapshot"]
  >;
  readonly optionsFor: typeof approvalOptionsFor;
};

/** Which tool calls are this page's browser calls, and where each stands. */
type BridgeCallInputs = {
  readonly isBrowserTool: (toolName: string) => boolean;
  /** Issued calls whose execution has not begun. */
  readonly waiting: ReadonlySet<string>;
  /** Whether this page's own stream delivered the call. */
  readonly deliveredHere: (toolCallId: string) => boolean;
  readonly approvals: BridgeApprovals | undefined;
};

/** What the hook gathers on each render for the view. */
export type BridgeViewInputs = {
  /** The display messages, before the panel strips a browser result's metadata. */
  readonly messages: readonly PetrinautAiMessage[];
  readonly isRunning: boolean;
  /** The message a local Stop ended, while the transcript still ends in its turn. */
  readonly stoppedMessageId: string | null;
  /** The message a reply-less ending is anchored to, likewise. */
  readonly noReplyMessageId: string | null;
  /** The reply the latest turn's failure ended, or null when it ended none. */
  readonly failedMessageId: string | null;
  /** This page's user message not yet admitted. */
  readonly sendingMessageId: string | null;
  /**
   * This page's latest send is out and the conversation's own messages hold
   * no reply after it yet: the AI SDK publishes the sent message up to 80 ms
   * after the send begins, and a host's display may leave it out. Until a
   * reply follows it, the turn has no response.
   */
  readonly awaitingReplyToSend: boolean;
  /** This page's user message kept after a failure that may not have reached the record. */
  readonly unconfirmedMessageId: string | null;
  readonly stopPending: boolean;
  readonly calls: BridgeCallInputs;
  readonly outOfDate: boolean;
  readonly notice: Error | null | undefined;
};

/** Where `notice.source` says a bridge notice came from. */
export const panelNoticeSource = "ai-assistant.panel";

const runningStatus: ConversationMessageStatus = { type: "running" };
const completeStatus: ConversationMessageStatus = { type: "complete" };
const noReplyStatus: ConversationMessageStatus = {
  type: "complete",
  noReply: true,
};
const cancelledStatus: ConversationMessageStatus = {
  type: "incomplete",
  reason: "cancelled",
};
const errorStatus: ConversationMessageStatus = {
  type: "incomplete",
  reason: "error",
};

const assistantStatusOf = (
  message: PetrinautAiMessage,
  isResponse: boolean,
  inputs: BridgeViewInputs,
): ConversationMessageStatus => {
  if (message.metadata?.stopped || message.id === inputs.stoppedMessageId) {
    return cancelledStatus;
  }
  if (message.metadata?.failed || message.id === inputs.failedMessageId) {
    return errorStatus;
  }
  if (isResponse && inputs.isRunning) {
    return runningStatus;
  }
  return message.id === inputs.noReplyMessageId
    ? noReplyStatus
    : completeStatus;
};

const sendStateOf = (
  message: PetrinautAiMessage,
  inputs: BridgeViewInputs,
): ConversationUserMessage["sendState"] =>
  message.id === inputs.sendingMessageId
    ? "sending"
    : message.id === inputs.unconfirmedMessageId
      ? "unconfirmed"
      : undefined;

/** The envelope's metadata: endings live only in `status`. */
const envelopeMetadataOf = (metadata: PetrinautAiMessage["metadata"]) => {
  if (metadata === undefined) return undefined;
  const { stopped: _stopped, failed: _failed, ...rest } = metadata;
  return rest;
};

/**
 * A reopened user message can still hold reasoning or tool parts from its
 * record, and a user message in the view may not carry them.
 */
const isUserMessagePart = (
  part: ConversationMessagePart,
): part is ConversationUserMessagePart =>
  isTextUIPart(part) || isFileUIPart(part) || isDataUIPart(part);

type EnvelopeCacheEntry = {
  /** A status constant or a send state, so identity compares it. */
  readonly derived:
    | ConversationMessageStatus
    | ConversationUserMessage["sendState"];
  readonly envelope: ConversationMessage;
};

/**
 * Keyed by the source message, so an unchanged message keeps its envelope and
 * `toThreadMessages` keeps its conversion.
 */
const envelopeCache = new WeakMap<PetrinautAiMessage, EnvelopeCacheEntry>();

const envelopeOf = (
  message: PetrinautAiMessage,
  isResponse: boolean,
  inputs: BridgeViewInputs,
): ConversationMessage => {
  const status =
    message.role === "assistant"
      ? assistantStatusOf(message, isResponse, inputs)
      : undefined;
  const sendState =
    message.role === "user" ? sendStateOf(message, inputs) : undefined;
  const derived = status ?? sendState;
  const cached = envelopeCache.get(message);
  if (cached !== undefined && cached.derived === derived) {
    return cached.envelope;
  }
  const metadata = envelopeMetadataOf(message.metadata);
  const base = {
    id: message.id,
    ...(metadata === undefined ? {} : { metadata }),
  };
  const envelope: ConversationMessage =
    message.role === "system"
      ? { ...base, role: "system", parts: message.parts }
      : status === undefined
        ? {
            ...base,
            role: "user",
            parts: message.parts.filter(isUserMessagePart),
            ...(sendState === undefined ? {} : { sendState }),
          }
        : { ...base, role: "assistant", parts: message.parts, status };
  envelopeCache.set(message, { derived, envelope });
  return envelope;
};

const spokenLinePartTypes = new Set([
  "data-voiceAgentReply",
  "data-voiceAgentWrapUp",
]);

/**
 * A host may project Live's spoken reply or wrap-up as its own assistant
 * message. It is never Brunch's response, so it must not take over the
 * running reply, its ending or the waiting row.
 */
export const isSpokenLine = (message: PetrinautAiMessage) =>
  message.role === "assistant" &&
  message.parts.length > 0 &&
  message.parts.every((part) => spokenLinePartTypes.has(part.type));

/**
 * The index of the turn's response: the last message that is neither a
 * system note nor a spoken line, since either can trail the reply they
 * annotate while it streams. -1 for none.
 */
export const responseIndexOf = (messages: readonly PetrinautAiMessage[]) =>
  messages.findLastIndex(
    (message) => message.role !== "system" && !isSpokenLine(message),
  );

/**
 * Keyed by the user message a Stop ended before any reply, so the reply that
 * stands for that Stop keeps its identity while the Stop holds.
 */
const stoppedBeforeReplyCache = new WeakMap<
  PetrinautAiMessage,
  ConversationMessage
>();

/**
 * A Stop that landed before any reply is anchored to the user's message. It
 * ends in an empty cancelled reply after the rest of the transcript, the shape
 * the record gives an aborted turn.
 */
const stoppedBeforeReplyOf = (
  response: PetrinautAiMessage | undefined,
  inputs: BridgeViewInputs,
): ConversationMessage | undefined => {
  if (
    response === undefined ||
    response.role !== "user" ||
    response.id !== inputs.stoppedMessageId
  ) {
    return undefined;
  }
  const cached = stoppedBeforeReplyCache.get(response);
  if (cached !== undefined) return cached;
  const reply: ConversationMessage = {
    id: `${response.id}:stopped`,
    role: "assistant",
    parts: [],
    status: cancelledStatus,
  };
  stoppedBeforeReplyCache.set(response, reply);
  return reply;
};

/** The display messages in the view's envelope. */
const conversationMessagesOf = (
  inputs: BridgeViewInputs,
): ConversationMessage[] => {
  // Until the send's reply begins, the last reply belongs to the turn before.
  const responseIndex = inputs.awaitingReplyToSend
    ? -1
    : responseIndexOf(inputs.messages);
  const envelopes = inputs.messages.map((message, index) =>
    envelopeOf(message, index === responseIndex, inputs),
  );
  const stoppedBeforeReply = stoppedBeforeReplyOf(
    inputs.messages[responseIndex],
    inputs,
  );
  return stoppedBeforeReply === undefined
    ? envelopes
    : [...envelopes, stoppedBeforeReply];
};

const callEntries = {
  waiting: { status: "waiting" },
  running: { status: "running" },
  done: { status: "done" },
  failed: { status: "failed" },
  ended: { status: "ended" },
  refusedByPerson: { status: "ended", approved: false },
} as const satisfies Record<string, ConversationCall>;

const awaitingConsentEntries = new Map<string, ConversationCall>();

/** One entry per set of options, so an unchanged approval keeps its entry. */
const awaitingConsentEntryOf = (
  options: readonly ApprovalOptionKind[],
): ConversationCall => {
  const key = options.join(" ");
  const existing = awaitingConsentEntries.get(key);
  if (existing !== undefined) return existing;
  const entry: ConversationCall = {
    status: "awaiting-consent",
    approval: { options: [...options] },
  };
  awaitingConsentEntries.set(key, entry);
  return entry;
};

const callOf = (
  part: Extract<PetrinautAiMessage["parts"][number], { toolCallId: string }>,
  inputs: BridgeCallInputs,
): ConversationCall | undefined => {
  const toolName = getToolName(part);
  if (!inputs.isBrowserTool(toolName)) return undefined;
  const { toolCallId } = part;
  const approvals = inputs.approvals;
  if (approvals?.pending.has(toolCallId)) {
    return awaitingConsentEntryOf(approvals.optionsFor(toolName));
  }
  // A refusal is stored as the call's output, so the gate's word comes first.
  // The gate remembers refusals only: a call it allowed and one it never held
  // both read as past it, so no entry says a call was allowed. Of its
  // refusals, only a person's Deny says what the person chose; a call stopped
  // or closed before anyone answered ends with no answer.
  if (approvals?.approvalState(toolCallId) === "refused") {
    return approvals.refusedByPerson(toolCallId)
      ? callEntries.refusedByPerson
      : callEntries.ended;
  }
  switch (part.state) {
    case "output-available":
      return callEntries.done;
    case "output-error":
    case "output-denied":
      return callEntries.failed;
    case "input-streaming":
      return undefined;
    default:
      if (inputs.waiting.has(toolCallId)) return callEntries.waiting;
      return inputs.deliveredHere(toolCallId) ? callEntries.running : undefined;
  }
};

/**
 * This page's browser calls by `toolCallId`. A call delivered to another page
 * gets no entry: the bridge can't tell such a call from one never run, so it
 * never reports `held-elsewhere`.
 */
const conversationCallsOf = (
  messages: readonly PetrinautAiMessage[],
  inputs: BridgeCallInputs,
): Record<string, ConversationCall> => {
  const calls: Record<string, ConversationCall> = {};
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (!isToolUIPart(part)) continue;
      const call = callOf(part, inputs);
      if (call !== undefined) calls[part.toolCallId] = call;
    }
  }
  return calls;
};

/** One notice per failure, so a notice keeps its identity while its failure is shown. */
const noticesByFailure = new WeakMap<Error, NonNullable<ConversationNotice>>();

const noticeOf = (error: Error | null | undefined): ConversationNotice => {
  if (error === null || error === undefined) return undefined;
  const known = noticesByFailure.get(error);
  if (known !== undefined) return known;
  const notice = { source: panelNoticeSource, message: error.message };
  noticesByFailure.set(error, notice);
  return notice;
};

/** The view the inputs describe, before it is compared with the last one. */
export const conversationViewOf = (
  inputs: BridgeViewInputs,
): ConversationView => ({
  messages: conversationMessagesOf(inputs),
  isRunning: inputs.isRunning,
  stopPending: inputs.stopPending,
  // The panel can't tell another tab's running turn from its own (its status
  // comes only from its local stream), so Stop shows whenever a reply runs.
  mayStop: inputs.isRunning,
  calls: conversationCallsOf(inputs.messages, inputs.calls),
  outOfDate: inputs.outOfDate,
  notice: noticeOf(inputs.notice),
});

const sameItems = <Item>(
  left: readonly Item[],
  right: readonly Item[],
): boolean =>
  left.length === right.length &&
  left.every((item, index) => item === right[index]);

const sameCalls = (
  left: ConversationView["calls"],
  right: ConversationView["calls"],
): boolean => {
  const leftIds = Object.keys(left);
  return (
    leftIds.length === Object.keys(right).length &&
    leftIds.every((toolCallId) => left[toolCallId] === right[toolCallId])
  );
};

/** Whether two views show the same thing, by the identity of their messages and call entries. */
const sameConversationView = (
  left: ConversationView,
  right: ConversationView,
): boolean =>
  left.isRunning === right.isRunning &&
  left.stopPending === right.stopPending &&
  left.mayStop === right.mayStop &&
  left.outOfDate === right.outOfDate &&
  left.notice === right.notice &&
  sameItems(left.messages, right.messages) &&
  sameCalls(left.calls, right.calls);

/** What the actions call, read when an action runs. */
export type BridgeHandlers = Pick<
  ConversationActions,
  "stop" | "retrySend" | "dismissNotice"
> & {
  readonly isRunning: () => boolean;
  /** Shows that a send was refused because a reply runs. */
  readonly refuseBusySend: () => void;
  /** The typed composer's send, which restores the draft if it fails. */
  readonly submitTypedText: (text: string) => void;
  readonly resolveApproval: (
    toolCallId: string,
    kind: ApprovalOptionKind,
  ) => void;
};

/** Stable actions over handlers read when each runs. */
export const createConversationActions = (
  handlers: () => BridgeHandlers,
): ConversationActions => ({
  send: ({ text }) => {
    const current = handlers();
    // The runtime calls `onNew` while a reply runs; only its Send button is
    // disabled then. The panel refuses, as its own composer always has.
    if (current.isRunning()) {
      current.refuseBusySend();
      return;
    }
    current.submitTypedText(text);
  },
  stop: () => handlers().stop(),
  respondToApproval: ({ toolCallId, kind }) =>
    handlers().resolveApproval(toolCallId, kind),
  retrySend: (messageId) => handlers().retrySend(messageId),
  dismissNotice: () => handlers().dismissNotice(),
});

/**
 * A `ConversationSource` whose view the hook sets as it renders. `update`
 * keeps the last view while nothing it shows changed, so `getView` returns the
 * same object; `publish`, run after commit, tells subscribers of a new one.
 */
export const createConversationSourceStore = (
  handlers: () => BridgeHandlers,
  initial: ConversationView,
) => {
  const listeners = new Set<() => void>();
  let current = initial;
  let published = initial;
  const source: ConversationSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getView: () => current,
    actions: createConversationActions(handlers),
  };
  return {
    source,
    update: (candidate: ConversationView): ConversationView => {
      if (!sameConversationView(current, candidate)) current = candidate;
      return current;
    },
    publish: () => {
      if (published === current) return;
      published = current;
      for (const listener of listeners) listener();
    },
  };
};
