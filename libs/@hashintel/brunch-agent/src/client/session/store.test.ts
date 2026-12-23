import { expect, test, vi } from "vitest";

import { createConversationStore } from "./conversation-store";
import { sendNotices, stopNotices } from "./reduce-conversation";
import { selectConversationStateView } from "./select-conversation-state-view";
import { ConversationSendRefusal } from "./send-refusal";

import type { ConversationApprovals } from "./conversation-approvals";
import type {
  ConversationBackend,
  RunnableBrowserCall,
} from "./conversation-backend";
import type { ObservedConversation } from "./conversation-record";
import type { ApprovalOptionKind } from "./conversation-view";
import type {
  ConversationEvent,
  ConversationSend,
} from "./reduce-conversation";

/** A backend whose observation never changes and whose `submit` and `stop` do what the test says. */
const storeWith = (
  submit: ConversationBackend["submit"],
  stop: ConversationBackend["stop"] = async () => "stop-requested",
) => {
  const backend: ConversationBackend = {
    observe: () => () => {},
    submit: vi.fn(submit),
    stop: vi.fn(stop),
    browserCalls: { run: async () => {} },
  };
  const restoreDraft = vi.fn<(text: string) => void>();
  const report = vi.fn<(error: unknown) => void>();
  const events: ConversationEvent[] = [];
  const store = createConversationStore({
    backend,
    tools: { runsInBrowser: () => false },
    execute: async () => ({ output: undefined }),
    restoreDraft,
    report,
    onStep: (event) => events.push(event),
  });
  return {
    store,
    submit: backend.submit,
    stop: backend.stop,
    restoreDraft,
    report,
    events,
  };
};

/** The first call the store made to the backend's `stop`. */
const stopCallOf = (stop: ConversationBackend["stop"]) => {
  const call = vi.mocked(stop).mock.calls[0];
  if (call === undefined)
    throw new Error("The backend was never asked to stop.");
  return call;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const requested: ConversationEvent = {
  type: "sendRequested",
  messageId: "page-1",
  text: "Read the net.",
};

test("a rejection that is not a typed refusal counts as unconfirmed and is sent once more", async () => {
  const lost = new TypeError("The network connection was lost.");
  const { store, submit, restoreDraft, report, events } = storeWith(
    async () => {
      throw lost;
    },
  );
  store.dispatch(requested);
  await settle();

  expect(events.filter(({ type }) => type === "sendRefused")).toEqual([
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "unconfirmed",
      error: lost,
    },
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "unconfirmed",
      error: lost,
    },
  ]);
  expect(
    vi
      .mocked(submit)
      .mock.calls.map(([send]: [ConversationSend]) => send.state),
  ).toEqual(["sending", "confirming"]);
  expect(store.getState().sends.map(({ state }) => state)).toEqual([
    "unconfirmed",
  ]);
  expect(restoreDraft).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith(lost);
  store.close();
});

test("a send refused as not admitted reaches the store's restoreDraft and report callbacks", async () => {
  const refusal = new ConversationSendRefusal("not-admitted");
  const { store, restoreDraft, report } = storeWith(async () => {
    throw refusal;
  });
  store.dispatch(requested);
  await settle();

  expect(restoreDraft).toHaveBeenCalledExactlyOnceWith("Read the net.");
  expect(report).toHaveBeenCalledExactlyOnceWith(refusal);
  expect(store.getState().sends).toEqual([]);
  expect(store.getState().notice).toEqual(sendNotices.notAdmitted);
  store.close();
});

test("a Stop waits for the send's admission, then asks the backend, still wanted until a settlement clears it", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, stop } = storeWith(() => admission.promise);
  store.dispatch(requested);
  store.dispatch({ type: "stopRequested" });
  expect(stop).not.toHaveBeenCalled();
  expect(store.getState().stop).toMatchObject({ awaiting: ["page-1"] });

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).toHaveBeenCalledOnce();
  const [submissionId, { stillWanted }] = stopCallOf(stop);
  expect(submissionId).toBe("submission-1");
  expect(stillWanted()).toBe(true);
  expect(store.getState().stop).toMatchObject({ state: "requested" });

  store.dispatch({
    type: "observed",
    observation: {
      phase: "live",
      record: {
        conversationId: "conversation-1",
        messages: [],
        settlements: [{ submissionId: "submission-1", outcome: "aborted" }],
      },
      error: undefined,
    },
  });
  expect(store.getState().stop).toBeUndefined();
  expect(stillWanted()).toBe(false);
  store.close();
});

test("a leave Stop is no longer wanted once this page sends again", async () => {
  // The first send's answers are lost; the second is admitted.
  const { store, stop } = storeWith(
    async ({ messageId }) => {
      if (messageId === "page-0") {
        throw new TypeError("The network connection was lost.");
      }
      return { submissionId: "submission-1" };
    },
    () => new Promise(() => {}),
  );
  store.dispatch({ ...requested, messageId: "page-0" });
  await settle();
  store.dispatch(requested);
  await settle();
  store.dispatch({ type: "pageLeft" });
  expect(stop).toHaveBeenCalledOnce();
  const [submissionId, { stillWanted }] = stopCallOf(stop);
  expect(submissionId).toBe("submission-1");
  expect(stillWanted()).toBe(true);

  // The lost send, retried after the leave: the new message wins.
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  expect(stillWanted()).toBe(false);
  store.close();
});

test("a Stop the backend answers already-settled leaves nothing pending", async () => {
  const { store, events } = storeWith(
    async () => ({ submissionId: "submission-1" }),
    async () => "already-settled",
  );
  store.dispatch(requested);
  await settle();
  store.dispatch({ type: "stopRequested" });
  await settle();
  expect(events.at(-1)).toEqual({
    type: "stopAnswered",
    stopId: 1,
    result: "already-settled",
  });
  expect(store.getState().stop).toBeUndefined();
  store.close();
});

test("a Stop the backend fails is reported and marked failed", async () => {
  const failure = new TypeError("The network connection was lost.");
  const { store, report } = storeWith(
    async () => ({ submissionId: "submission-1" }),
    async () => {
      throw failure;
    },
  );
  store.dispatch(requested);
  await settle();
  store.dispatch({ type: "stopRequested" });
  await settle();
  expect(report).toHaveBeenCalledExactlyOnceWith(failure);
  expect(store.getState().stop).toMatchObject({ state: "failed" });
  expect(store.getState().notice).toEqual(stopNotices.failed);
  store.close();
});

test("a leave Stop waiting for an admission still goes out after the store closes", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, stop } = storeWith(() => admission.promise);
  const listener = vi.fn();
  store.subscribe(listener);
  store.dispatch(requested);
  store.dispatch({ type: "pageLeft" });
  store.close();
  listener.mockClear();

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).toHaveBeenCalledOnce();
  const [submissionId, { stillWanted }] = stopCallOf(stop);
  expect(submissionId).toBe("submission-1");
  expect(stillWanted()).toBe(true);
  expect(listener).not.toHaveBeenCalled();

  // Released once the Stop has gone out: nothing more is taken in.
  const before = store.getState();
  store.dispatch({ type: "stopRequested" });
  expect(store.getState()).toBe(before);
});

test("a Stop the person pressed while a send is admitted still goes out after the store closes", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, stop } = storeWith(() => admission.promise);
  store.dispatch(requested);
  store.dispatch({ type: "stopRequested" });
  store.close();

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).toHaveBeenCalledOnce();
  expect(stopCallOf(stop)[0]).toBe("submission-1");
});

test("closing with no Stop pending sends nothing once an admission lands", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, stop, report } = storeWith(() => admission.promise);
  store.dispatch(requested);
  store.close();

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  expect(store.getState().sends.map(({ state }) => state)).toEqual(["sending"]);
});

test("a failed leave Stop after the store closes still reaches report, and nothing else changes", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const failure = new TypeError("The network connection was lost.");
  const { store, stop, report } = storeWith(
    () => admission.promise,
    async () => {
      throw failure;
    },
  );
  const listener = vi.fn();
  store.subscribe(listener);
  store.dispatch(requested);
  store.dispatch({ type: "pageLeft" });
  store.close();
  listener.mockClear();

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledExactlyOnceWith(failure);
  // The failure is not taken in: the Stop is not marked failed, and no notice is set.
  expect(listener).not.toHaveBeenCalled();
  expect(store.getState().stop).toMatchObject({
    submissionIds: ["submission-1"],
    state: "requested",
  });
  expect(store.getState().notice).toBeUndefined();
});

test("a send refused as not admitted after the store closes, while a Stop waits for it, is still reported", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const refusal = new ConversationSendRefusal("not-admitted");
  const { store, report, restoreDraft } = storeWith(() => admission.promise);
  store.dispatch(requested);
  store.dispatch({ type: "pageLeft" });
  store.close();

  admission.reject(refusal);
  await settle();
  expect(report).toHaveBeenCalledExactlyOnceWith(refusal);
  expect(restoreDraft).not.toHaveBeenCalled();
});

/** An approval gate that holds a call its admission asks about until answered or its signal aborts. */
const approvalGate = () => {
  const pending = new Map<string, (allowed: boolean) => void>();
  const refused = new Set<string>();
  const deniedByPerson = new Set<string>();
  const listeners = new Set<() => void>();
  let snapshot: ReadonlySet<string> = new Set();
  const settleCall = (toolCallId: string, allowed: boolean) => {
    const resolveCall = pending.get(toolCallId);
    if (resolveCall === undefined) return false;
    pending.delete(toolCallId);
    if (!allowed) refused.add(toolCallId);
    snapshot = new Set(pending.keys());
    for (const listener of listeners) listener();
    resolveCall(allowed);
    return true;
  };
  const approvals: ConversationApprovals = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getPendingSnapshot: () => snapshot,
    approvalState: (toolCallId) =>
      pending.has(toolCallId)
        ? "awaiting"
        : refused.has(toolCallId)
          ? "refused"
          : null,
    refusedByPerson: (toolCallId) => deniedByPerson.has(toolCallId),
    optionsFor: () => ["allow-once", "allow-always", "reject-once"],
    resolve: vi.fn((toolCallId: string, kind: ApprovalOptionKind) => {
      if (kind === "reject-once" && pending.has(toolCallId)) {
        deniedByPerson.add(toolCallId);
      }
      return settleCall(toolCallId, kind !== "reject-once");
    }),
  };
  const request = ({ toolCallId, signal }: RunnableBrowserCall) =>
    new Promise<boolean>((resolveCall) => {
      if (signal.aborted) {
        refused.add(toolCallId);
        resolveCall(false);
        return;
      }
      pending.set(toolCallId, resolveCall);
      signal.addEventListener("abort", () => settleCall(toolCallId, false), {
        once: true,
      });
      snapshot = new Set(pending.keys());
      for (const listener of listeners) listener();
    });
  return { approvals, request };
};

/**
 * A store whose backend admits `page-1` as `submission-1`, whose observation
 * the test sets, and whose browser calls ask `approvals` before they run.
 */
const storeWithApprovals = () => {
  const { approvals, request } = approvalGate();
  let emit: (observation: ObservedConversation) => void = () => {};
  const execute = vi.fn(async () => ({ output: { removed: true } }));
  const backend: ConversationBackend = {
    observe: (listener) => {
      emit = listener;
      return () => {
        emit = () => {};
      };
    },
    submit: async () => ({ submissionId: "submission-1" }),
    stop: vi.fn(async () => "stop-requested" as const),
    browserCalls: {
      run: async (call, runCall) => {
        if (!(await request(call))) return;
        await runCall(call.input);
      },
    },
  };
  const store = createConversationStore({
    backend,
    tools: { runsInBrowser: () => true },
    execute,
    restoreDraft: () => {},
    report: vi.fn(),
    approvals,
  });
  const observeCall = () =>
    emit({
      phase: "live",
      record: {
        conversationId: "conversation-1",
        messages: [
          {
            id: "assistant-1",
            role: "assistant",
            purpose: "assistant",
            display: "visible",
            submissionId: "submission-1",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "removePlace",
                toolCallId: "call-1",
                state: "input-available",
                input: { placeId: "place-1" },
              },
            ],
          },
        ],
        settlements: [],
      },
      error: undefined,
    });
  const view = () => selectConversationStateView(store.getState(), approvals);
  return { store, approvals, execute, observeCall, view };
};

test("a call awaiting consent shows in the view as the gate changes, and an answer passes back to the gate", async () => {
  const { store, approvals, execute, observeCall, view } = storeWithApprovals();
  const listener = vi.fn();
  store.subscribe(listener);
  store.dispatch(requested);
  await settle();
  observeCall();
  await settle();
  expect(view().calls).toEqual({
    "call-1": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    },
  });
  expect(execute).not.toHaveBeenCalled();

  listener.mockClear();
  store.respondToApproval({ toolCallId: "call-1", kind: "allow-always" });
  expect(approvals.resolve).toHaveBeenCalledExactlyOnceWith(
    "call-1",
    "allow-always",
  );
  // The gate's change alone tells the store's listeners.
  expect(listener).toHaveBeenCalled();
  await settle();
  expect(execute).toHaveBeenCalledOnce();
  expect(view().calls).toEqual({ "call-1": { status: "done" } });
  store.close();
});

test("each answer the person picks reaches the gate as its kind", () => {
  const { store, approvals } = storeWithApprovals();
  store.respondToApproval({ toolCallId: "call-1", kind: "allow-once" });
  store.respondToApproval({ toolCallId: "call-1", kind: "reject-once" });
  expect(vi.mocked(approvals.resolve).mock.calls).toEqual([
    ["call-1", "allow-once"],
    ["call-1", "reject-once"],
  ]);
  store.close();
});

test("a refused call ends, and its action never runs", async () => {
  const { store, execute, observeCall, view } = storeWithApprovals();
  store.dispatch(requested);
  await settle();
  observeCall();
  await settle();
  store.respondToApproval({ toolCallId: "call-1", kind: "reject-once" });
  await settle();
  expect(view().calls).toStrictEqual({
    "call-1": { status: "ended", approved: false },
  });
  expect(execute).not.toHaveBeenCalled();
  store.close();
});

test("a Stop while a call awaits consent ends it, and a later answer changes nothing and runs nothing", async () => {
  const { store, approvals, execute, observeCall, view } = storeWithApprovals();
  store.dispatch(requested);
  await settle();
  observeCall();
  await settle();
  expect(view().calls["call-1"]?.status).toBe("awaiting-consent");

  store.dispatch({ type: "stopRequested" });
  await settle();
  expect(view().calls).toStrictEqual({ "call-1": { status: "ended" } });
  expect(approvals.getPendingSnapshot().size).toBe(0);

  store.respondToApproval({ toolCallId: "call-1", kind: "allow-once" });
  expect(vi.mocked(approvals.resolve).mock.results.at(-1)?.value).toBe(false);
  await settle();
  expect(execute).not.toHaveBeenCalled();
  expect(view().calls).toStrictEqual({ "call-1": { status: "ended" } });
  store.close();
});

test("a closed store no longer follows the gate or passes answers to it", () => {
  const { store, approvals } = storeWithApprovals();
  const listener = vi.fn();
  store.subscribe(listener);
  store.close();
  store.respondToApproval({ toolCallId: "call-1", kind: "allow-once" });
  expect(approvals.resolve).not.toHaveBeenCalled();
});
