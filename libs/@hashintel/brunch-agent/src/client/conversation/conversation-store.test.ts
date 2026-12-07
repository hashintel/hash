import { expect, test, vi } from "vitest";

import { createConversationStore } from "./conversation-store";
import { sendNotices } from "./reduce-conversation";
import { ConversationSendRefusal } from "./send-refusal";

import type { ConversationBackend } from "./conversation-backend";
import type {
  ConversationEvent,
  ConversationSend,
} from "./reduce-conversation";

/** A backend whose observation never changes and whose `submit` does what the test says. */
const storeWith = (submit: ConversationBackend["submit"]) => {
  const backend: ConversationBackend = {
    observe: () => () => {},
    submit: vi.fn(submit),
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
  return { store, submit: backend.submit, restoreDraft, report, events };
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
