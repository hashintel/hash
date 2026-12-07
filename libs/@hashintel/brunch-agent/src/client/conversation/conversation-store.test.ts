import { expect, test, vi } from "vitest";

import { createConversationStore } from "./conversation-store";
import { sendNotices, stopNotices } from "./reduce-conversation";
import { ConversationSendRefusal } from "./send-refusal";

import type { ConversationBackend } from "./conversation-backend";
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
    execute: async () => undefined,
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
  expect(store.getState().stop).toMatchObject({ messageId: "page-1" });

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
    submissionId: "submission-1",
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
