/**
 * The panel's controller state as a `ConversationSource`: the bridge between
 * `usePanelConversation` and the conversation runtime. The hook gathers what
 * the view shows on each render; this module shapes it, keeps every message,
 * call entry and view whose content did not change, and builds the actions.
 * `getView` is stable only while the host's display projection
 * (`mapMessagesForDisplay`) keeps the references of messages it leaves alone.
 */

import { isToolUIPart } from "ai";

import type {
  ApprovalOptionKind,
  ConversationActions,
  ConversationCall,
  ConversationMessage,
  ConversationMessagePart,
  ConversationMessageStatus,
  ConversationSource,
  ConversationUserMessagePart,
  ConversationView,
} from "../../../../client/conversation/conversation-view";
import type { ToolApprovalState } from "../../../../client/tools/tool-approval-state";
import type { PetrinautAiMessage } from "../types";

type ConversationNotice = ConversationView["notice"];

/** What the approval gate tells the view about the calls it holds. */
export type BridgeApprovals = {
  readonly pending: ReadonlySet<string>;
  readonly approvalState: (toolCallId: string) => ToolApprovalState | null;
  readonly optionsFor: (toolName: string) => readonly ApprovalOptionKind[];
};

/** Which tool calls are this page's browser calls, and where each stands. */
export type BridgeCallInputs = {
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
  /** The latest turn failed, so the last assistant message ended in error. */
  readonly lastTurnFailed: boolean;
  /** This page's user message not yet admitted. */
  readonly sendingMessageId: string | null;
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
  isLast: boolean,
  inputs: BridgeViewInputs,
): ConversationMessageStatus => {
  if (message.metadata?.stopped || message.id === inputs.stoppedMessageId) {
    return cancelledStatus;
  }
  if (message.metadata?.failed || (isLast && inputs.lastTurnFailed)) {
    return errorStatus;
  }
  if (isLast && inputs.isRunning) {
    return runningStatus;
  }
  return message.id === inputs.noReplyMessageId
    ? noReplyStatus
    : completeStatus;
};

const sendStateOf = (
  message: PetrinautAiMessage,
  inputs: BridgeViewInputs,
): "sending" | "unconfirmed" | undefined =>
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
 * The panel sends a user message as text alone, and a reopened one holds only
 * what the record stored for the human: text, files and data. Anything else is
 * left out, since a user message in the view may not carry it.
 */
const isUserMessagePart = (
  part: ConversationMessagePart,
): part is ConversationUserMessagePart =>
  part.type === "text" || part.type === "file" || part.type.startsWith("data-");

type EnvelopeCacheEntry = {
  /** A status constant or a send state, so identity compares it. */
  readonly derived:
    | ConversationMessageStatus
    | "sending"
    | "unconfirmed"
    | undefined;
  readonly envelope: ConversationMessage;
};

/**
 * Keyed by the source message, so an unchanged message keeps its envelope and
 * `toThreadMessages` keeps its conversion.
 */
const envelopeCache = new WeakMap<PetrinautAiMessage, EnvelopeCacheEntry>();

const envelopeOf = (
  message: PetrinautAiMessage,
  isLast: boolean,
  inputs: BridgeViewInputs,
): ConversationMessage => {
  const status =
    message.role === "assistant"
      ? assistantStatusOf(message, isLast, inputs)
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
    status === undefined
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

/**
 * The display messages in the view's envelope. System messages have no place
 * in the contract and are left out.
 */
export const conversationMessagesOf = (
  inputs: BridgeViewInputs,
): ConversationMessage[] => {
  const lastIndex = inputs.messages.length - 1;
  return inputs.messages.flatMap((message, index) =>
    message.role === "system"
      ? []
      : [envelopeOf(message, index === lastIndex, inputs)],
  );
};

const callEntries = {
  waiting: { status: "waiting" },
  running: { status: "running" },
  done: { status: "done" },
  failed: { status: "failed" },
  ended: { status: "ended" },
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

const toolNameOf = (
  part: Extract<PetrinautAiMessage["parts"][number], { toolCallId: string }>,
) =>
  part.type === "dynamic-tool"
    ? part.toolName
    : part.type.slice("tool-".length);

const callOf = (
  part: Extract<PetrinautAiMessage["parts"][number], { toolCallId: string }>,
  inputs: BridgeCallInputs,
): ConversationCall | undefined => {
  const toolName = toolNameOf(part);
  if (!inputs.isBrowserTool(toolName)) return undefined;
  const { toolCallId } = part;
  const approvals = inputs.approvals;
  if (approvals?.pending.has(toolCallId)) {
    return awaitingConsentEntryOf(approvals.optionsFor(toolName));
  }
  // A refusal is stored as the call's output, so the gate's word comes first.
  if (approvals?.approvalState(toolCallId) === "refused") {
    return callEntries.ended;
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
export const conversationCallsOf = (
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

const noticeOf = (error: Error | null | undefined): ConversationNotice =>
  error === null || error === undefined
    ? undefined
    : { source: panelNoticeSource, message: error.message };

/** The view the inputs describe, before it is compared with the last one. */
export const conversationViewOf = (
  inputs: BridgeViewInputs,
): ConversationView => ({
  messages: conversationMessagesOf(inputs),
  isRunning: inputs.isRunning,
  stopPending: inputs.stopPending,
  // On the bridge the panel can't tell another tab's running turn from its
  // own (its status comes only from its local stream), so it keeps today's
  // Stop, shown whenever a reply runs. Telling them apart is the model's (C3).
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

const sameNotice = (left: ConversationNotice, right: ConversationNotice) =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    left.source === right.source &&
    left.message === right.message);

/** Whether two views show the same thing, by the identity of their messages and call entries. */
export const sameConversationView = (
  left: ConversationView,
  right: ConversationView,
): boolean =>
  left.isRunning === right.isRunning &&
  left.stopPending === right.stopPending &&
  left.mayStop === right.mayStop &&
  left.outOfDate === right.outOfDate &&
  sameNotice(left.notice, right.notice) &&
  sameItems(left.messages, right.messages) &&
  sameCalls(left.calls, right.calls);

/** What the actions call, read when an action runs. */
export type BridgeHandlers = {
  readonly isRunning: () => boolean;
  /** Shows that a send was refused because a reply runs. */
  readonly refuseBusySend: () => void;
  /** The typed composer's send, which restores the draft if it fails. */
  readonly submitTypedText: (text: string) => void;
  readonly stop: () => void;
  readonly resolveApproval: (
    toolCallId: string,
    choice: "allow" | "always-allow" | "deny",
  ) => void;
  readonly retrySend: (messageId: string) => void;
  readonly dismissNotice: () => void;
};

const approvalChoiceOf = (kind: ApprovalOptionKind) =>
  kind === "allow-always"
    ? ("always-allow" as const)
    : kind === "allow-once"
      ? ("allow" as const)
      : ("deny" as const);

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
    handlers().resolveApproval(toolCallId, approvalChoiceOf(kind)),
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
