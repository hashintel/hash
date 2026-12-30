import { expect, test, vi } from "vitest";

import { viewFromSessionState } from "./page-view";
import { SubmitRefusal } from "./server-adapter";
import { createSessionStore } from "./store";
import { sendNotices, stopNotices } from "./transition";

import type { ApprovalOptionKind } from "../thread/view";
import type { ApprovalGate } from "./approval-gate";
import type { ServerAdapter, RunnableBrowserCall } from "./server-adapter";
import type { ObservationSnapshot, RecordedMessage } from "./server-record";
import type { SessionEvent, LocalSend } from "./transition";

/** A server adapter whose observation never changes and whose `submit` and `stop` do what the test says. */
const storeWith = (
  submit: ServerAdapter["submit"],
  stop: ServerAdapter["stop"] = async () => "stop-requested",
) => {
  const serverAdapter: ServerAdapter = {
    observe: () => () => {},
    submit: vi.fn(submit),
    stop: vi.fn(stop),
    reconnect: vi.fn(),
    browserCalls: { run: async () => {} },
  };
  const restoreDraft = vi.fn<(text: string) => void>();
  const report = vi.fn<(error: unknown) => void>();
  const events: SessionEvent[] = [];
  const store = createSessionStore({
    serverAdapter,
    tools: { runsInBrowser: () => false },
    execute: async () => undefined,
    restoreDraft,
    report,
    onStep: (event) => events.push(event),
  });
  return {
    store,
    submit: serverAdapter.submit,
    stop: serverAdapter.stop,
    reconnect: serverAdapter.reconnect,
    restoreDraft,
    report,
    events,
  };
};

/** The first call the store made to the server adapter's `stop`. */
const stopCallOf = (stop: ServerAdapter["stop"]) => {
  const call = vi.mocked(stop).mock.calls[0];
  if (call === undefined)
    throw new Error("The server adapter was never asked to stop.");
  return call;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const requested: SessionEvent = {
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
    vi.mocked(submit).mock.calls.map(([send]: [LocalSend]) => send.state),
  ).toEqual(["sending", "confirming"]);
  expect(store.getState().sends.map(({ state }) => state)).toEqual([
    "unconfirmed",
  ]);
  expect(restoreDraft).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith(lost);
  store.close();
});

test("a send refused as not admitted reaches the store's restoreDraft and report callbacks", async () => {
  const refusal = new SubmitRefusal("not-admitted");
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

test("a Stop waits for the send's admission, then asks the server adapter, still wanted until a settlement clears it", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, stop } = storeWith(() => admission.promise);
  store.dispatch(requested);
  store.dispatch({ type: "stopRequested" });
  expect(stop).not.toHaveBeenCalled();
  expect(store.getState().stop).toMatchObject({ awaiting: ["page-1"] });

  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(stop).toHaveBeenCalledOnce();
  const [{ stillWanted }] = stopCallOf(stop);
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
  const [{ stillWanted }] = stopCallOf(stop);
  expect(stillWanted()).toBe(true);

  // The lost send, retried after the leave: the new message wins.
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  expect(stillWanted()).toBe(false);
  store.close();
});

test("a Stop the server adapter answers already-settled leaves nothing pending", async () => {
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

test("a Stop the server adapter fails is reported and marked failed", async () => {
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
  const [{ stillWanted }] = stopCallOf(stop);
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
  const refusal = new SubmitRefusal("not-admitted");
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
  const approvals: ApprovalGate = {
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
 * A store whose server adapter admits `page-1` as `submission-1`, whose observation
 * the test sets, and whose browser calls ask `approvals` before they run.
 */
const storeWithApprovals = () => {
  const { approvals, request } = approvalGate();
  let emit: (observation: ObservationSnapshot) => void = () => {};
  const execute = vi.fn(async () => ({ removed: true }));
  const serverAdapter: ServerAdapter = {
    observe: (listener) => {
      emit = listener;
      return () => {
        emit = () => {};
      };
    },
    submit: async () => ({ submissionId: "submission-1" }),
    stop: vi.fn(async () => "stop-requested" as const),
    reconnect: () => {},
    browserCalls: {
      run: async (call, runCall) => {
        if (!(await request(call))) return;
        await runCall(call.input);
      },
    },
  };
  const store = createSessionStore({
    serverAdapter,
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
  const view = () => viewFromSessionState(store.getState(), approvals);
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

const hostTurn = {
  messageId: "host-1",
  text: "The experiment finished.",
} as const;

/** A host's context that changes between reads, and counts them. */
const versionsRead = () => {
  let reads = 0;
  const contextFor = vi.fn(() => {
    reads += 1;
    return { versionLoad: `version-${reads}` };
  });
  return contextFor;
};

/** What each `submit` carried, in order. */
const submittedOf = (submit: ServerAdapter["submit"]) =>
  vi
    .mocked(submit)
    .mock.calls.map(([send]: [LocalSend]) => [
      send.messageId,
      send.text,
      send.context,
      send.state,
    ]);

const observedWith = (
  messages: readonly RecordedMessage[],
  settled: readonly string[] = [],
): SessionEvent => ({
  type: "observed",
  observation: {
    phase: "live",
    record: {
      conversationId: "conversation-1",
      messages,
      settlements: settled.map((submissionId) => ({
        submissionId,
        outcome: "completed",
      })),
    },
    error: undefined,
  },
});

test("a host turn resolves on admission, leaves the draft alone, and a re-entry joins it", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store, submit, restoreDraft } = storeWith(() => admission.promise);
  const first = store.sendFromHost(hostTurn);
  const again = store.sendFromHost({ ...hostTurn, text: "Changed." });
  expect(submit).toHaveBeenCalledOnce();
  expect(vi.mocked(submit).mock.calls[0]?.[0]).toMatchObject({
    messageId: "host-1",
    text: "The experiment finished.",
    host: true,
  });

  admission.resolve({ submissionId: "submission-1" });
  await expect(first).resolves.toBe("admitted");
  await expect(again).resolves.toBe("admitted");
  // Still waiting for the record: a later re-entry is answered at once.
  await expect(store.sendFromHost(hostTurn)).resolves.toBe("admitted");
  expect(submit).toHaveBeenCalledOnce();
  expect(restoreDraft).not.toHaveBeenCalled();
  store.close();
});

test("a host turn refused while this page's send is still on its way answers not admitted without entering the sends", async () => {
  const { store, submit, restoreDraft } = storeWith(
    () => new Promise(() => {}),
  );
  store.dispatch(requested);
  await expect(store.sendFromHost(hostTurn)).resolves.toBe("not-admitted");
  expect(submit).toHaveBeenCalledOnce();
  expect(store.getState().sends.map(({ messageId }) => messageId)).toEqual([
    "page-1",
  ]);
  expect(restoreDraft).not.toHaveBeenCalled();
  store.close();
});

test("a host turn the server refuses answers not admitted and restores no draft", async () => {
  const refusal = new SubmitRefusal("not-admitted");
  const { store, restoreDraft, report } = storeWith(async () => {
    throw refusal;
  });
  await expect(store.sendFromHost(hostTurn)).resolves.toBe("not-admitted");
  expect(restoreDraft).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith(refusal);
  expect(store.getState().notice).toEqual(sendNotices.notSent);
  store.close();
});

test("an unconfirmed host turn is retried under the same send, its first payload and context, whatever the retry carries", async () => {
  const lost = new TypeError("The network connection was lost.");
  const answers: Array<() => Promise<{ submissionId: string }>> = [
    () => Promise.reject(lost),
    () => Promise.reject(lost),
    () => Promise.reject(new SubmitRefusal("not-admitted")),
    () => Promise.resolve({ submissionId: "submission-1" }),
  ];
  const { store, submit } = storeWith(() => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error("Submitted too often.");
    return answer();
  });
  const contextFor = versionsRead();
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "unconfirmed",
  );
  // A definite refusal of a retry says nothing about the lost sends.
  await expect(
    store.sendFromHost({ ...hostTurn, text: "Changed." }, contextFor),
  ).resolves.toBe("unconfirmed");
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "admitted",
  );
  expect(contextFor).toHaveBeenCalledOnce();
  expect(submittedOf(submit)).toEqual([
    [
      "host-1",
      "The experiment finished.",
      { versionLoad: "version-1" },
      "sending",
    ],
    [
      "host-1",
      "The experiment finished.",
      { versionLoad: "version-1" },
      "confirming",
    ],
    [
      "host-1",
      "The experiment finished.",
      { versionLoad: "version-1" },
      "sending",
    ],
    [
      "host-1",
      "The experiment finished.",
      { versionLoad: "version-1" },
      "sending",
    ],
  ]);
  store.close();
});

test("closing mid-admission answers a dispatched host turn unconfirmed, and a later answer drives nothing", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store } = storeWith(() => admission.promise);
  const receipts: string[] = [];
  void store.sendFromHost(hostTurn).then((outcome) => receipts.push(outcome));
  store.close();
  await settle();
  expect(receipts).toEqual(["unconfirmed"]);
  admission.resolve({ submissionId: "submission-1" });
  await settle();
  expect(receipts).toEqual(["unconfirmed"]);
  // A later send hears what is known of the turn, and sends nothing.
  const contextFor = versionsRead();
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "unconfirmed",
  );
  expect(contextFor).not.toHaveBeenCalled();
});

test("a host turn a listener sends as the store closes was never dispatched: not admitted, and never submitted", async () => {
  const { store, submit } = storeWith(() => new Promise(() => {}));
  let receipt: Promise<string> | undefined;
  const unsubscribe = store.subscribe(() => {
    unsubscribe();
    receipt = store.sendFromHost(hostTurn);
    store.close();
  });
  store.dispatch({
    type: "observed",
    observation: {
      phase: "live",
      record: {
        conversationId: "conversation-1",
        messages: [],
        settlements: [],
      },
      error: undefined,
    },
  });
  await settle();
  expect(receipt).toBeDefined();
  await expect(receipt).resolves.toBe("not-admitted");
  expect(submit).not.toHaveBeenCalled();
});

/** The record's message for a host turn, under the page's id or the admission's submission. */
const hostMessage = (
  ids: { readonly id?: string; readonly submissionId?: string } = {},
): RecordedMessage => ({
  id: ids.id ?? "record-1",
  role: "user",
  purpose: "user",
  display: "visible",
  ...(ids.submissionId === undefined ? {} : { submissionId: ids.submissionId }),
  parts: [{ type: "text", text: "The experiment finished." }],
});

test("a listener that ends the store when a host turn's row appears hears it may have gone out, as it did", async () => {
  const { store, submit } = storeWith(() => new Promise(() => {}));
  const unsubscribe = store.subscribe(() => {
    if (store.getState().sends.length === 0) return;
    unsubscribe();
    store.close();
  });
  const outcome = await store.sendFromHost(hostTurn);
  expect(submit).toHaveBeenCalledOnce();
  expect(outcome).toBe("unconfirmed");
});

test("a listener that ends the store as a host turn's answer arrives hears that answer", async () => {
  for (const [answer, expected] of [
    [() => Promise.resolve({ submissionId: "submission-1" }), "admitted"],
    [() => Promise.reject(new SubmitRefusal("not-admitted")), "not-admitted"],
  ] as const) {
    const { store } = storeWith(answer);
    const outcome = store.sendFromHost(hostTurn);
    const unsubscribe = store.subscribe(() => {
      if (store.getState().sends.some(({ state }) => state === "sending")) {
        return;
      }
      unsubscribe();
      store.close();
    });
    await expect(outcome).resolves.toBe(expected);
  }
});

test("a host turn refused outright is sent again under its first text and context, its context read once", async () => {
  const refusal = () => Promise.reject(new SubmitRefusal("not-admitted"));
  const answers = [
    refusal,
    refusal,
    () => Promise.resolve({ submissionId: "submission-1" }),
  ];
  const { store, submit } = storeWith(() => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error("Submitted too often.");
    return answer();
  });
  const contextFor = versionsRead();
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "not-admitted",
  );
  await expect(
    store.sendFromHost({ ...hostTurn, text: "Changed." }, contextFor),
  ).resolves.toBe("not-admitted");
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "admitted",
  );
  expect(contextFor).toHaveBeenCalledOnce();
  expect(submittedOf(submit)).toEqual(
    Array.from({ length: 3 }, () => [
      "host-1",
      "The experiment finished.",
      { versionLoad: "version-1" },
      "sending",
    ]),
  );
  store.close();
});

test("a host turn the thread's retry admitted answers admitted once the record replaced its row, and is not sent again", async () => {
  const lost = new TypeError("The network connection was lost.");
  const answers = [
    () => Promise.reject(lost),
    () => Promise.reject(lost),
    () => Promise.resolve({ submissionId: "submission-1" }),
  ];
  const { store, submit } = storeWith(() => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error("Submitted too often.");
    return answer();
  });
  const contextFor = versionsRead();
  await expect(store.sendFromHost(hostTurn, contextFor)).resolves.toBe(
    "unconfirmed",
  );
  // The person retries it from the thread.
  store.dispatch({ type: "sendRetried", messageId: "host-1" });
  await settle();
  store.dispatch(
    observedWith(
      [hostMessage({ submissionId: "submission-1" })],
      ["submission-1"],
    ),
  );
  expect(store.getState().sends).toEqual([]);

  await expect(
    store.sendFromHost({ ...hostTurn, text: "Changed." }, contextFor),
  ).resolves.toBe("admitted");
  expect(submit).toHaveBeenCalledTimes(3);
  expect(contextFor).toHaveBeenCalledOnce();
  store.close();
});

test("a host turn the record showed stays admitted: a stale refusal of its first request answers no later send", async () => {
  const first = Promise.withResolvers<{ submissionId: string }>();
  const { store, submit } = storeWith(() => first.promise);
  const outcome = store.sendFromHost(hostTurn);
  store.dispatch(observedWith([hostMessage({ id: "host-1" })]));
  await expect(outcome).resolves.toBe("admitted");

  const again = store.sendFromHost(hostTurn);
  first.reject(new SubmitRefusal("not-admitted"));
  await settle();
  await expect(again).resolves.toBe("admitted");
  expect(submit).toHaveBeenCalledOnce();
  store.close();
});

test("an unconfirmed host turn sent again as the record shows it answers admitted, not left waiting", async () => {
  const lost = new TypeError("The network connection was lost.");
  const { store, submit } = storeWith(() => Promise.reject(lost));
  await expect(store.sendFromHost(hostTurn)).resolves.toBe("unconfirmed");

  let retried: Promise<string> | undefined;
  const unsubscribe = store.subscribe(() => {
    unsubscribe();
    store.dispatch(observedWith([hostMessage({ id: "host-1" })]));
    retried = store.sendFromHost(hostTurn);
  });
  store.dispatch(observedWith([]));
  expect(retried).toBeDefined();
  const settled = await Promise.race([
    retried,
    settle().then(() => "still waiting"),
  ]);
  expect(settled).toBe("admitted");
  expect(submit).toHaveBeenCalledTimes(2);
  store.close();
});

test("a host turn's context is read only by its first send, never by a joining send or after close", async () => {
  const admission = Promise.withResolvers<{ submissionId: string }>();
  const { store } = storeWith(() => admission.promise);
  const contextFor = versionsRead();
  const first = store.sendFromHost(hostTurn, contextFor);
  const joined = store.sendFromHost(hostTurn, contextFor);
  expect(contextFor).toHaveBeenCalledOnce();
  store.close();
  await expect(first).resolves.toBe("unconfirmed");
  await expect(joined).resolves.toBe("unconfirmed");
  await expect(
    store.sendFromHost({ ...hostTurn, messageId: "host-2" }, contextFor),
  ).resolves.toBe("not-admitted");
  expect(contextFor).toHaveBeenCalledOnce();
});

test("a retry or send a listener asks for as the store closes never goes out, whoever asked for it", async () => {
  const lost = new TypeError("The network connection was lost.");
  for (const asked of [
    { type: "sendRetried", messageId: "host-1" },
    { type: "sendRequested", messageId: "page-2", text: "Read it again." },
  ] as const satisfies readonly SessionEvent[]) {
    const { store, submit } = storeWith(() => Promise.reject(lost));
    await expect(store.sendFromHost(hostTurn)).resolves.toBe("unconfirmed");
    expect(submit).toHaveBeenCalledTimes(2);
    const unsubscribe = store.subscribe(() => {
      unsubscribe();
      // As the thread's retry and the composer ask for theirs, then the page leaves.
      store.dispatch(asked);
      store.dispatch({ type: "pageLeft" });
      store.close();
    });
    store.dispatch(observedWith([]));
    await settle();
    expect(submit).toHaveBeenCalledTimes(2);
  }
});

test("reconnect reaches the server adapter while the store is open, and never after it closes", () => {
  const { store, submit, reconnect } = storeWith(async () => ({
    submissionId: "submission-1",
  }));
  store.reconnect();
  expect(reconnect).toHaveBeenCalledOnce();
  store.close();
  store.reconnect();
  expect(reconnect).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
});
