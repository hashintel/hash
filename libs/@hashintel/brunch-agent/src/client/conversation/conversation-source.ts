import { selectConversationStateView } from "./select-conversation-state-view";

import type { ConversationApprovalsView } from "./conversation-approvals";
import type { ConversationStore } from "./conversation-store";
import type {
  ConversationActions,
  ConversationCall,
  ConversationSource,
  ConversationView,
} from "./conversation-view";
import type {
  ConversationState,
  ConversationTools,
} from "./reduce-conversation";

/** Where `notice.source` says a notice came from, as the panel's own notices name it. */
const noticeSourcePrefix = "ai-assistant";

export type ConversationSourceOptions<Context> = {
  /** Which tools run in the browser: an issued call of another page's submission shows as held elsewhere. */
  readonly tools: ConversationTools;
  /** The approval gate given to the store, so the view shows and follows its calls. */
  readonly approvals?: ConversationApprovalsView;
  /** The host context a send carries, read when the person sends. */
  readonly contextFor?: () => Context | undefined;
  /** The page's id for a new message; a random UUID when omitted. */
  readonly newMessageId?: () => string;
};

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

/** Whether two views show the same thing, by the identity of their messages, call entries and notice. */
const sameView = (left: ConversationView, right: ConversationView) =>
  left.isRunning === right.isRunning &&
  left.stopPending === right.stopPending &&
  left.mayStop === right.mayStop &&
  left.outOfDate === right.outOfDate &&
  left.notice === right.notice &&
  sameItems(left.messages, right.messages) &&
  sameCalls(left.calls, right.calls);

/**
 * The conversation store as the runtime reads it. `getView` returns the same
 * object until the store's state or the approval gate's pending calls change
 * what it shows. A message keeps its object from one view to the next while
 * the record keeps the message's object, as the live projection does for a
 * message that did not change; a call entry and the notice keep theirs too.
 * The actions are one object for the source's life, each dispatching to
 * the store. `subscribe` is the store's, which also tells of each change at
 * the approval gate: pass the store and the source the same gate.
 */
export const createConversationSource = <Context>(
  store: ConversationStore<Context>,
  {
    tools,
    approvals,
    contextFor,
    newMessageId = () => crypto.randomUUID(),
  }: ConversationSourceOptions<Context>,
): ConversationSource => {
  const callEntries = new Map<string, ConversationCall>();
  /**
   * One entry per status and answer, and one per set of options for a call
   * awaiting consent, so a refused call and a stopped one never share one.
   */
  const callEntryOf = (call: ConversationCall): ConversationCall => {
    const key =
      call.status === "awaiting-consent"
        ? `${call.status}:${call.approval.options.join(" ")}`
        : call.approved === undefined
          ? call.status
          : `${call.status}:approved=${call.approved}`;
    const existing = callEntries.get(key);
    if (existing !== undefined) return existing;
    callEntries.set(key, call);
    return call;
  };

  /** The state's notice the view's notice was made from. */
  let noticeShown: {
    from: ConversationState["notice"];
    notice: ConversationView["notice"];
  } = { from: undefined, notice: undefined };

  const select = (previous: ConversationView | undefined): ConversationView => {
    const selected = selectConversationStateView(
      store.getState(),
      approvals,
      tools,
    );
    const calls: Record<string, ConversationCall> = {};
    for (const [toolCallId, call] of Object.entries(selected.calls)) {
      calls[toolCallId] = callEntryOf(call);
    }
    // One view notice per notice in the state: a repeated failure is a new
    // notice there, and so here.
    if (selected.notice !== noticeShown.from) {
      noticeShown = {
        from: selected.notice,
        notice:
          selected.notice === undefined
            ? undefined
            : {
                source: `${noticeSourcePrefix}.${selected.notice.source}`,
                message: selected.notice.message,
              },
      };
    }
    const candidate: ConversationView = {
      ...selected,
      calls,
      notice: noticeShown.notice,
    };
    return previous !== undefined && sameView(previous, candidate)
      ? previous
      : candidate;
  };

  // What the view was selected from: the store's state and the gate's
  // pending calls. The store keeps its state object when only the gate
  // changes, so the gate's snapshot is part of the key.
  let selectedFrom = {
    state: store.getState(),
    pending: approvals?.getPendingSnapshot(),
  };
  let view = select(undefined);

  const actions: ConversationActions = {
    send: ({ text }) => {
      const context = contextFor?.();
      store.dispatch({
        type: "sendRequested",
        messageId: newMessageId(),
        text,
        ...(context === undefined ? {} : { context }),
      });
    },
    stop: () => store.dispatch({ type: "stopRequested" }),
    respondToApproval: (response) => store.respondToApproval(response),
    retrySend: (messageId) =>
      store.dispatch({ type: "sendRetried", messageId }),
    dismissNotice: () => store.dispatch({ type: "noticeDismissed" }),
  };

  return {
    subscribe: store.subscribe,
    getView: () => {
      const state = store.getState();
      const pending = approvals?.getPendingSnapshot();
      if (state !== selectedFrom.state || pending !== selectedFrom.pending) {
        selectedFrom = { state, pending };
        view = select(view);
      }
      return view;
    },
    actions,
  };
};
