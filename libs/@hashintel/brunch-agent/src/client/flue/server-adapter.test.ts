import { createFlueClient, FlueApiError } from "@flue/sdk";
import { describe, expect, test, vi } from "vitest";

import { ledgerCommentsMessage } from "@hashintel/brunch-agent";

import { SubmitRefusal } from "../session/server-adapter";
import { createSessionStore } from "../session/store";
import { sourceFromStore } from "../session/store-source";
import { mayStop, stopNotices } from "../session/transition";
import { createFlueServerAdapter } from "./server-adapter";

import type { LocalSend } from "../session/transition";
import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

type Observation = ReturnType<FlueClient["observe"]>;

/**
 * A Flue client whose observation starts in `phase` and whose `send` does
 * what the test says. `show` makes the observation hold `conversation`.
 */
const fakeClient = (
  phase: AgentConversationObservationSnapshot["phase"],
  send: FlueClient["send"],
  conversation?: AgentConversationObservationSnapshot["conversation"],
) => {
  let snapshot: AgentConversationObservationSnapshot = {
    conversation,
    offset: undefined,
    phase,
    error: undefined,
  };
  const listeners = new Set<() => void>();
  const refresh = vi.fn();
  const observation = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    close: () => listeners.clear(),
  } as unknown as Observation;
  const show = (shown: FlueConversationState) => {
    snapshot = { ...snapshot, conversation: shown, phase: "live" };
    for (const listener of listeners) listener();
  };
  const sendMock = vi.fn(send);
  const abort = vi.fn<FlueClient["abort"]>(async () => ({ aborted: true }));
  const client = {
    url: "http://brunch.test/agents/petrinaut/instance",
    observe: () => observation,
    send: sendMock,
    abort,
  } as unknown as FlueClient;
  return { client, refresh, send: sendMock, abort, show };
};

const serverAdapterFor = (
  client: FlueClient,
  overrides: Partial<Parameters<typeof createFlueServerAdapter>[0]> = {},
) =>
  createFlueServerAdapter({
    client,
    liveToolStream: { headers: {} },
    tools: { clientToolNames: new Set() },
    actorKey: "owner",
    binding: { conversationId: "conversation-1", documentId: "document-1" },
    browserCalls: {
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision: () => true,
    },
    ...overrides,
  });

const send: LocalSend<PetrinautSubmissionContext> = {
  messageId: "page-1",
  text: "Read the net.",
  context: undefined,
  state: "sending",
};

const admitted: FlueClient["send"] = async () => ({
  streamUrl: "http://brunch.test/stream",
  offset: "-1",
  submissionId: "submission-1",
  uid: "instance",
  deduplicated: false,
});

const refusalOf = async (submission: Promise<unknown>) => {
  const error = await submission.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(SubmitRefusal);
  return error as SubmitRefusal;
};

test("a send resolves on admission with its submission, under the chat transport's delivery key", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const serverAdapter = serverAdapterFor(client);
  await expect(serverAdapter.submit(send)).resolves.toEqual({
    submissionId: "submission-1",
  });
  expect(clientSend).toHaveBeenCalledWith({
    idempotencyKey: "ai-sdk:user:page-1",
    message: { kind: "user", body: "Read the net." },
    initialData: {
      binding: { conversationId: "conversation-1", documentId: "document-1" },
    },
  });
  serverAdapter.close();
});

const comments = [{ id: "n1", records: ["e1"], text: "There are two crews." }];
const versionLoad = {
  id: "version-1",
  decisionTime: "2026-12-22T10:00:00.000Z",
};

test("a turn marked as Ledger comments goes as the comment signal, carrying the version load, under its own delivery key", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const serverAdapter = serverAdapterFor(client);
  await serverAdapter.submit({
    ...send,
    messageId: "comments-1",
    text: ledgerCommentsMessage(comments).body,
    context: { versionLoad },
    host: true,
    ledgerComments: true,
  });
  expect(clientSend).toHaveBeenCalledWith({
    idempotencyKey: "ai-sdk:signal:comments-1",
    message: ledgerCommentsMessage(comments, { versionLoad }),
    initialData: {
      binding: { conversationId: "conversation-1", documentId: "document-1" },
    },
  });
  serverAdapter.close();
});

test("a host turn not marked as comments stays the person's text, its references read as for any send", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const serverAdapter = serverAdapterFor(client);
  const text = ledgerCommentsMessage(comments).body;
  await serverAdapter.submit({ ...send, text, host: true });
  expect(clientSend).toHaveBeenCalledWith(
    expect.objectContaining({
      idempotencyKey: "ai-sdk:user:page-1",
      message: { kind: "user", body: text },
    }),
  );
  serverAdapter.close();
});

test("a send refused before admission is not admitted", async () => {
  const { client } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  const refusal = await refusalOf(serverAdapterFor(client).submit(send));
  expect(refusal.reason).toBe("not-admitted");
  expect(refusal.cause).toMatchObject({
    name: "FlueChatAdmissionError",
    failure: { kind: "rejected", status: 400 },
  });
});

test.each([
  ["lost", new TypeError("fetch failed")],
  ["failed at a gateway", new FlueApiError(502, "Bad gateway")],
])("a send whose answer was %s is unconfirmed", async (_case, failure) => {
  const { client } = fakeClient("absent", async () => {
    throw failure;
  });
  const refusal = await refusalOf(serverAdapterFor(client).submit(send));
  expect(refusal.reason).toBe("unconfirmed");
  expect(refusal.cause).toMatchObject({ failure: { kind: "ambiguous" } });
});

test("a send whose delivery key already names a submission resolves with that submission", async () => {
  const { client } = fakeClient("absent", async () => {
    throw new FlueApiError(409, {
      error: {
        type: "submission_conflict",
        message: "The delivery key already names another payload.",
        meta: { submissionId: "submission-0" },
      },
    });
  });
  await expect(serverAdapterFor(client).submit(send)).resolves.toEqual({
    submissionId: "submission-0",
  });
});

test("a send whose delivery key would pass the server's limit is never sent", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const refusal = await refusalOf(
    serverAdapterFor(client).submit({ ...send, messageId: "x".repeat(250) }),
  );
  expect(refusal.reason).toBe("not-admitted");
  expect(clientSend).not.toHaveBeenCalled();
});

test.each(["absent", "loading"] as const)(
  "an admission refreshes the observation once while it holds no record (%s)",
  async (phase) => {
    const { client, refresh } = fakeClient(phase, admitted);
    await serverAdapterFor(client).submit(send);
    expect(refresh).toHaveBeenCalledOnce();
  },
);

test("an admission does not refresh an observation that holds a record", async () => {
  const { client, refresh } = fakeClient("live", admitted, {
    conversationId: "conversation-1",
    messages: [],
    settlements: [],
  });
  await serverAdapterFor(client).submit(send);
  expect(refresh).not.toHaveBeenCalled();
});

test("a refused send does not refresh the observation", async () => {
  const { client, refresh } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  await refusalOf(serverAdapterFor(client).submit(send));
  expect(refresh).not.toHaveBeenCalled();
});

const wanted = { stillWanted: () => true };

const emptyRecord: FlueConversationState = {
  conversationId: "conversation-1",
  messages: [],
  settlements: [],
};

test.each([
  ["error", 1],
  ["connecting", 0],
  ["live", 0],
] as const)(
  "with a record kept and the observation %s, an admission, an answered Stop and Reconnect each refresh it %i times",
  async (phase, times) => {
    const { client, refresh, abort } = fakeClient(phase, admitted, emptyRecord);
    const serverAdapter = serverAdapterFor(client);
    await serverAdapter.submit(send);
    expect(refresh).toHaveBeenCalledTimes(times);
    await serverAdapter.stop(wanted);
    expect(refresh).toHaveBeenCalledTimes(times * 2);
    abort.mockResolvedValueOnce({ aborted: false });
    await serverAdapter.stop(wanted);
    expect(refresh).toHaveBeenCalledTimes(times * 3);
    serverAdapter.reconnect();
    expect(refresh).toHaveBeenCalledTimes(times * 4);
  },
);

test("a Stop that is withdrawn or fails does not refresh a failed observation", async () => {
  const { client, refresh, abort } = fakeClient("error", admitted, emptyRecord);
  const serverAdapter = serverAdapterFor(client);
  await serverAdapter.stop({ stillWanted: () => false });
  abort.mockRejectedValueOnce(new FlueApiError(500, "Unavailable"));
  await expect(serverAdapter.stop(wanted)).rejects.toThrow();
  expect(refresh).not.toHaveBeenCalled();
});

test.each([
  [true, "stop-requested"],
  [false, "already-settled"],
] as const)(
  "a Stop is Flue's abort, answered %s as %s",
  async (aborted, result) => {
    const { client, abort } = fakeClient("live", admitted);
    abort.mockResolvedValueOnce({ aborted });
    await expect(serverAdapterFor(client).stop(wanted)).resolves.toBe(result);
    expect(abort).toHaveBeenCalledOnce();
  },
);

test("a Stop no longer wanted when it would go out is withdrawn without an abort", async () => {
  const { client, abort } = fakeClient("live", admitted);
  await expect(
    serverAdapterFor(client).stop({ stillWanted: () => false }),
  ).resolves.toBe("withdrawn");
  expect(abort).not.toHaveBeenCalled();
});

test("a Stop checks it is still wanted just before the abort, without waiting for a send still being admitted", async () => {
  const { client, abort } = fakeClient("live", () => new Promise(() => {}));
  const serverAdapter = serverAdapterFor(client);
  void serverAdapter.submit(send);
  const checks: number[] = [];
  const stopped = serverAdapter.stop({
    stillWanted: () => {
      checks.push(abort.mock.calls.length);
      return true;
    },
  });
  await expect(stopped).resolves.toBe("stop-requested");
  expect(checks).toEqual([0]);
  expect(abort).toHaveBeenCalledOnce();
});

test("a Stop whose abort fails rejects", async () => {
  const { client, abort } = fakeClient("live", admitted);
  const failure = new FlueApiError(500, "Unavailable");
  abort.mockRejectedValueOnce(failure);
  await expect(serverAdapterFor(client).stop(wanted)).rejects.toBe(failure);
});

// A Stop through the real store and this serverAdapter.

/** A send the test answers when it says, one per attempt. */
const heldSends = () => {
  const attempts: PromiseWithResolvers<
    Awaited<ReturnType<FlueClient["send"]>>
  >[] = [];
  const send: FlueClient["send"] = () => {
    const attempt =
      Promise.withResolvers<Awaited<ReturnType<FlueClient["send"]>>>();
    attempts.push(attempt);
    return attempt.promise;
  };
  const attempt = (index: number) => {
    const held = attempts[index];
    if (held === undefined) throw new Error(`No attempt ${index} was sent.`);
    return held;
  };
  return { send, attempts, attempt };
};

const admittedAs = (submissionId: string) => ({
  streamUrl: "http://brunch.test/stream",
  offset: "-1",
  submissionId,
  uid: "instance",
  deduplicated: false,
});

const lostAnswer = () => new TypeError("fetch failed");

/** The record showing another page's reply still running. */
const anotherReplyRunning: FlueConversationState = {
  conversationId: "conversation-1",
  messages: [
    {
      id: "user-9",
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId: "submission-9",
      parts: [{ type: "text", text: "Lay out the net.", state: "done" }],
    },
  ],
  settlements: [],
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A store on this serverAdapter, over a record that starts empty. */
const storeOn = (send: FlueClient["send"]) => {
  const fake = fakeClient("live", send, {
    conversationId: "conversation-1",
    messages: [],
    settlements: [],
  });
  const serverAdapter = serverAdapterFor(fake.client);
  const report = vi.fn<(error: unknown) => void>();
  const store = createSessionStore<PetrinautSubmissionContext>({
    serverAdapter,
    tools: { runsInBrowser: () => false },
    execute: async () => undefined,
    restoreDraft: () => {},
    report,
  });
  return { ...fake, serverAdapter, store, report };
};

const sendText = (messageId: string) =>
  ({ type: "sendRequested", messageId, text: "Read the net." }) as const;

test.each([
  ["admits it", () => admittedAs("submission-1")],
  ["loses its answer too", undefined],
] as const)(
  "a Stop waits for the send pending when pressed, through its automatic repeat, then aborts once when the repeat %s",
  async (_case, repeatAnswer) => {
    const held = heldSends();
    const { store, abort, show, send, serverAdapter } = storeOn(held.send);
    store.dispatch(sendText("page-1"));
    show(anotherReplyRunning);
    store.dispatch({ type: "stopRequested" });
    expect(store.getState().stop).toMatchObject({
      submissionIds: ["submission-9"],
      state: "requested",
    });

    // The send's answer is lost: it is sent once more under the same key.
    held.attempt(0).reject(lostAnswer());
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0].idempotencyKey).toBe(
      send.mock.calls[0]?.[0].idempotencyKey,
    );
    expect(store.getState().sends.map(({ state }) => state)).toEqual([
      "confirming",
    ]);
    // The repeat is held: an abort now would miss a submission it admits.
    await settle();
    expect(abort).not.toHaveBeenCalled();

    if (repeatAnswer === undefined) held.attempt(1).reject(lostAnswer());
    else held.attempt(1).resolve(repeatAnswer());
    await settle();
    expect(abort).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
    await settle();
    expect(abort).toHaveBeenCalledOnce();
    store.close();
    serverAdapter.close();
  },
);

test("a Stop does not wait for a retry the person clicks after it, even under the retried send's key", async () => {
  const held = heldSends();
  const { store, abort, show, send, serverAdapter } = storeOn(held.send);
  // One send's answers are both lost: it is unconfirmed.
  store.dispatch(sendText("page-0"));
  held.attempt(0).reject(lostAnswer());
  await settle();
  held.attempt(1).reject(lostAnswer());
  await settle();
  expect(store.getState().sends.map(({ state }) => state)).toEqual([
    "unconfirmed",
  ]);
  // A second send is pending when another page's reply shows and Stop is pressed.
  store.dispatch(sendText("page-1"));
  show(anotherReplyRunning);
  store.dispatch({ type: "stopRequested" });

  // The unconfirmed send is retried after the Stop, and its answer never comes.
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  expect(send).toHaveBeenCalledTimes(4);
  expect(send.mock.calls[3]?.[0].idempotencyKey).toBe(
    send.mock.calls[0]?.[0].idempotencyKey,
  );
  await settle();
  expect(abort).not.toHaveBeenCalled();

  // The send pending at the Stop is admitted: the Stop goes out at once.
  held.attempt(2).resolve(admittedAs("submission-1"));
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  expect(
    store.getState().sends.find(({ messageId }) => messageId === "page-0"),
  ).toMatchObject({ state: "sending", retried: true });
  store.close();
  serverAdapter.close();
});

test("a Stop waiting for a pending send finishes after the store closes, through the send's repeat, with one abort", async () => {
  const held = heldSends();
  const { store, abort, show, send, serverAdapter, report } = storeOn(
    held.send,
  );
  store.dispatch(sendText("page-1"));
  show(anotherReplyRunning);
  store.dispatch({ type: "stopRequested" });
  store.close();
  serverAdapter.close();

  held.attempt(0).reject(lostAnswer());
  await settle();
  expect(send).toHaveBeenCalledTimes(2);
  expect(abort).not.toHaveBeenCalled();

  held.attempt(1).reject(lostAnswer());
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
});

// A Stop follows every send pending when it was pressed.

type HeldSends = ReturnType<typeof heldSends>;
type HeldStore = ReturnType<typeof storeOn>;

/**
 * `page-0` sent with both answers lost, then `page-1` sent and `page-0`
 * retried: two sends pending, `page-1` on attempt 2, `page-0` on attempt 3.
 */
const twoSendsPending = async (held: HeldSends, { store }: HeldStore) => {
  store.dispatch(sendText("page-0"));
  held.attempt(0).reject(lostAnswer());
  await settle();
  held.attempt(1).reject(lostAnswer());
  await settle();
  store.dispatch(sendText("page-1"));
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  expect(store.getState().sends.map(({ state }) => state)).toEqual([
    "sending",
    "sending",
  ]);
};

/** Loses the answer of attempt `index` and of the automatic repeat it starts. */
const loseBothAnswers = async (held: HeldSends, index: number) => {
  held.attempt(index).reject(lostAnswer());
  await settle();
  held.attempt(held.attempts.length - 1).reject(lostAnswer());
  await settle();
};

const notAdmitted = () => new FlueApiError(400, "Rejected");

/** `anotherReplyRunning`, settled. */
const anotherReplySettled: FlueConversationState = {
  ...anotherReplyRunning,
  settlements: [
    { submissionId: "submission-9", outcome: "completed", timestamp: "t" },
  ],
};

// The Stop and leave policies follow the same cohort, so the rows below
// alternate them rather than cross them.

const pressedStop = { type: "stopRequested" } as const;
const leaving = { type: "pageLeft" } as const;

describe("with two sends pending and nothing recorded", () => {
  test.each([
    ["a pressed Stop", pressedStop, "before"],
    ["leaving", leaving, "after"],
  ] as const)(
    "%s aborts once when the send the other loses its answers is admitted %s that loss",
    async (_case, press, order) => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, serverAdapter } = setup;
      await twoSendsPending(held, setup);
      store.dispatch(press);
      expect(store.getState().stop).toMatchObject({ state: "requested" });

      if (order === "before") {
        held.attempt(2).resolve(admittedAs("submission-1"));
        await settle();
        // The other send may still start work of its own.
        expect(abort).not.toHaveBeenCalled();
      }
      await loseBothAnswers(held, 3);
      expect(
        store.getState().sends.find(({ messageId }) => messageId === "page-0"),
      ).toMatchObject({ state: "unconfirmed" });
      if (order === "after") {
        expect(abort).not.toHaveBeenCalled();
        held.attempt(2).resolve(admittedAs("submission-1"));
        await settle();
      }
      expect(abort).toHaveBeenCalledOnce();
      await settle();
      expect(abort).toHaveBeenCalledOnce();
      store.close();
      serverAdapter.close();
    },
  );

  test("leaving aborts nothing and leaves nothing pending when neither send is admitted", async () => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, serverAdapter } = setup;
    await twoSendsPending(held, setup);
    store.dispatch(leaving);
    await loseBothAnswers(held, 3);
    held.attempt(2).reject(notAdmitted());
    await settle();
    expect(store.getState().sends.map(({ messageId }) => messageId)).toEqual([
      "page-0",
    ]);
    expect(store.getState().stop).toBeUndefined();
    expect(abort).not.toHaveBeenCalled();
    store.close();
    serverAdapter.close();
  });

  test("a pressed Stop does not follow a retry made after it, even under the same delivery key", async () => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, send, serverAdapter } = setup;
    await twoSendsPending(held, setup);
    store.dispatch(pressedStop);
    await loseBothAnswers(held, 3);
    // Retried after the press: a send of its own, never awaited.
    store.dispatch({ type: "sendRetried", messageId: "page-0" });
    expect(send.mock.calls.at(-1)?.[0].idempotencyKey).toBe(
      send.mock.calls[0]?.[0].idempotencyKey,
    );
    held.attempt(2).reject(notAdmitted());
    await settle();
    expect(store.getState().stop).toBeUndefined();

    held.attempt(held.attempts.length - 1).resolve(admittedAs("submission-1"));
    await settle();
    expect(abort).not.toHaveBeenCalled();
    store.close();
    serverAdapter.close();
  });

  test.each([
    ["a pressed Stop", pressedStop],
    ["leaving", leaving],
  ] as const)(
    "%s still aborts once after the store closes, when the surviving send is admitted",
    async (_case, press) => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, serverAdapter } = setup;
      await twoSendsPending(held, setup);
      store.dispatch(press);
      store.close();
      serverAdapter.close();

      await loseBothAnswers(held, 3);
      expect(abort).not.toHaveBeenCalled();
      held.attempt(2).resolve(admittedAs("submission-1"));
      await settle();
      expect(abort).toHaveBeenCalledOnce();
      await settle();
      expect(abort).toHaveBeenCalledOnce();
    },
  );
});

test("a pressed Stop whose running reply settles first still aborts once for a send pending at the press, admitted after the settlement", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort, show, serverAdapter } = setup;
  await twoSendsPending(held, setup);
  show(anotherReplyRunning);
  store.dispatch(pressedStop);
  expect(store.getState().stop).toMatchObject({ state: "requested" });

  show(anotherReplySettled);
  expect(store.getState().stop).toMatchObject({ state: "requested" });
  await loseBothAnswers(held, 3);
  expect(abort).not.toHaveBeenCalled();
  held.attempt(2).resolve(admittedAs("submission-1"));
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  expect(store.getState().stop).toMatchObject({
    submissionIds: ["submission-1"],
    state: "requested",
  });
  store.close();
  serverAdapter.close();
});

// A Stop is one logical Stop, whichever of its submissions settles first.

/** Holds each abort until the test answers it, in the order they went out. */
const heldAborts = ({ abort }: HeldStore) => {
  const answers: PromiseWithResolvers<{ aborted: boolean }>[] = [];
  abort.mockImplementation(() => {
    const answer = Promise.withResolvers<{ aborted: boolean }>();
    answers.push(answer);
    return answer.promise;
  });
  return answers;
};

/** A record showing only this page's own `submissionId`, running. */
const ownReplyRunning = (submissionId: string): FlueConversationState => ({
  conversationId: "conversation-1",
  messages: [
    {
      id: `user-${submissionId}`,
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId,
      parts: [{ type: "text", text: "Read the net.", state: "done" }],
    },
  ],
  settlements: [],
});

const abortFailure = () => new FlueApiError(500, "Unavailable");

const abortAnswers = [
  ["rejects", "failed"],
  ["answers it had nothing to stop", "cleared"],
] as const;

describe.each([
  [
    "already admitted",
    async (held: HeldSends, { store, show }: HeldStore) => {
      store.dispatch(sendText("page-1"));
      held.attempt(0).resolve(admittedAs("submission-1"));
      await settle();
      show(anotherReplyRunning);
      store.dispatch({ type: "stopRequested" });
    },
  ],
  [
    "still pending",
    async (held: HeldSends, { store, show }: HeldStore) => {
      store.dispatch(sendText("page-1"));
      show(anotherReplyRunning);
      store.dispatch({ type: "stopRequested" });
      held.attempt(0).resolve(admittedAs("submission-1"));
      await settle();
    },
  ],
] as const)(
  "a pressed Stop over another page's reply and this page's send %s",
  (_case, pressStop) => {
    test.each(abortAnswers)(
      "stays the same Stop when the reply its abort was keyed to settles first, and the abort %s",
      async (_answer, outcome) => {
        const held = heldSends();
        const setup = storeOn(held.send);
        const { store, abort, show, serverAdapter, report } = setup;
        const aborts = heldAborts(setup);
        await pressStop(held, setup);
        expect(abort).toHaveBeenCalledOnce();

        // The other page's reply settles while this page's runs on.
        show(anotherReplySettled);
        expect(store.getState().stop).toMatchObject({
          submissionIds: ["submission-1"],
          state: "requested",
        });

        const failure = abortFailure();
        if (outcome === "failed") aborts[0]?.reject(failure);
        else aborts[0]?.resolve({ aborted: false });
        await settle();
        if (outcome === "failed") {
          expect(store.getState().stop).toMatchObject({ state: "failed" });
          expect(store.getState().notice).toEqual(stopNotices.failed);
          expect(report).toHaveBeenCalledWith(failure);
        } else {
          expect(store.getState().stop).toBeUndefined();
        }
        // This page's reply still runs: Stop is offered again.
        expect(mayStop(store.getState())).toBe(true);
        expect(abort).toHaveBeenCalledOnce();
        store.close();
        serverAdapter.close();
      },
    );
  },
);

test.each(abortAnswers)(
  "a leave Stop withdrawn by a retry does not touch the Stop pressed next when its late abort %s",
  async (_answer, outcome) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, show, serverAdapter, report } = setup;
    const aborts = heldAborts(setup);
    // One send unconfirmed, a second admitted and running.
    store.dispatch(sendText("page-0"));
    await loseBothAnswers(held, 0);
    store.dispatch(sendText("page-1"));
    held.attempt(2).resolve(admittedAs("submission-1"));
    await settle();
    show(ownReplyRunning("submission-1"));

    store.dispatch({ type: "pageLeft" });
    expect(abort).toHaveBeenCalledOnce();
    // The retry withdraws the leave's Stop; the person then presses Stop.
    store.dispatch({ type: "sendRetried", messageId: "page-0" });
    expect(store.getState().stop).toBeUndefined();
    store.dispatch({ type: "stopRequested" });
    held.attempt(3).resolve(admittedAs("submission-2"));
    await settle();
    expect(abort).toHaveBeenCalledTimes(2);
    const replacement = store.getState().stop;
    expect(replacement).toMatchObject({ reason: "user", state: "requested" });

    const late = abortFailure();
    if (outcome === "failed") aborts[0]?.reject(late);
    else aborts[0]?.resolve({ aborted: false });
    await settle();
    expect(store.getState().stop).toBe(replacement);
    expect(store.getState().notice).toBeUndefined();
    if (outcome === "failed") expect(report).toHaveBeenCalledWith(late);

    // The replacement's own failure still counts.
    const current = abortFailure();
    aborts[1]?.reject(current);
    await settle();
    expect(store.getState().stop).toMatchObject({
      reason: "user",
      state: "failed",
    });
    expect(store.getState().notice).toEqual(stopNotices.failed);
    expect(report).toHaveBeenCalledWith(current);
    expect(abort).toHaveBeenCalledTimes(2);
    store.close();
    serverAdapter.close();
  },
);

test("leaving, with two of this page's sends admitted and a third pending, aborts once for the second when the first settles and the third loses both answers", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort, show, serverAdapter } = setup;
  // Three sends unconfirmed, then each retried: the first two retries
  // admitted, the third still pending.
  store.dispatch(sendText("page-0"));
  await loseBothAnswers(held, 0);
  store.dispatch(sendText("page-1"));
  await loseBothAnswers(held, 2);
  store.dispatch(sendText("page-2"));
  await loseBothAnswers(held, 4);
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  held.attempt(6).resolve(admittedAs("submission-a"));
  await settle();
  store.dispatch({ type: "sendRetried", messageId: "page-1" });
  held.attempt(7).resolve(admittedAs("submission-b"));
  await settle();
  store.dispatch({ type: "sendRetried", messageId: "page-2" });

  store.dispatch(leaving);
  expect(abort).not.toHaveBeenCalled();
  show({
    conversationId: "conversation-1",
    messages: [],
    settlements: [
      {
        submissionId: "submission-a",
        outcome: "completed",
        timestamp: "t",
      },
    ],
  });
  await loseBothAnswers(held, 8);
  expect(abort).toHaveBeenCalledOnce();
  expect(store.getState().stop).toMatchObject({
    submissionIds: ["submission-b"],
    state: "requested",
  });
  store.close();
  serverAdapter.close();
});

// A Stop pressed, then a retry made after it, then the page left: each
// action stops its own cohort, with at most one abort.

/**
 * `page-0` sent with both answers lost and `page-1` pending (attempt 2) when
 * Stop is pressed; `page-0` is then retried (attempt 3), after the press.
 */
const retryAfterStop = async (held: HeldSends, { store }: HeldStore) => {
  store.dispatch(sendText("page-0"));
  await loseBothAnswers(held, 0);
  store.dispatch(sendText("page-1"));
  store.dispatch({ type: "stopRequested" });
  store.dispatch({ type: "sendRetried", messageId: "page-0" });
  expect(store.getState().sends.map(({ state }) => state)).toEqual([
    "sending",
    "sending",
  ]);
};

/** Ends attempt `index`'s send as not admitted, or with both answers lost. */
const loseAdmission = async (
  held: HeldSends,
  index: number,
  how: "refused" | "lost",
) => {
  if (how === "lost") await loseBothAnswers(held, index);
  else {
    held.attempt(index).reject(notAdmitted());
    await settle();
  }
};

test.each([
  ["refused", "admitted at once", false],
  ["lost", "admitted by its automatic repeat", true],
] as const)(
  "leaving after a retry made after Stop, when the send pending at the press is %s, still follows the retry after the store closes and aborts once when it is %s",
  async (how, _case, repeat) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, send, serverAdapter } = setup;
    await retryAfterStop(held, setup);
    store.dispatch({ type: "pageLeft" });
    store.close();
    serverAdapter.close();

    await loseAdmission(held, 2, how);
    expect(abort).not.toHaveBeenCalled();
    if (repeat) {
      held.attempt(3).reject(lostAnswer());
      await settle();
      expect(send.mock.calls.at(-1)?.[0].idempotencyKey).toBe(
        send.mock.calls[3]?.[0].idempotencyKey,
      );
      expect(abort).not.toHaveBeenCalled();
    }
    held
      .attempt(repeat ? held.attempts.length - 1 : 3)
      .resolve(admittedAs("submission-a"));
    await settle();
    expect(abort).toHaveBeenCalledOnce();
    await settle();
    expect(abort).toHaveBeenCalledOnce();
  },
);

test("leaving after a retry made after Stop aborts once for each, when the send pending at the press is admitted after the retry", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort, serverAdapter } = setup;
  await retryAfterStop(held, setup);
  store.dispatch({ type: "pageLeft" });
  store.close();
  serverAdapter.close();

  // The retry is admitted first: the leave's Stop goes out for it alone.
  held.attempt(3).resolve(admittedAs("submission-a"));
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  // The send pending at the press is admitted next: the person's Stop goes out.
  held.attempt(2).resolve(admittedAs("submission-1"));
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
});

test.each([
  ["answered", true, "before"],
  ["still in flight", false, "after"],
] as const)(
  "leaving after a retry made after a Stop that has gone out, its abort %s, aborts once more for the retry, admitted %s the leave",
  async (_case, answered, order) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, serverAdapter } = setup;
    const aborts = heldAborts(setup);
    await retryAfterStop(held, setup);
    held.attempt(2).resolve(admittedAs("submission-1"));
    await settle();
    expect(abort).toHaveBeenCalledOnce();
    if (answered) {
      aborts[0]?.resolve({ aborted: true });
      await settle();
    }
    if (order === "before") {
      held.attempt(3).resolve(admittedAs("submission-a"));
      await settle();
      expect(abort).toHaveBeenCalledOnce();
    }
    store.dispatch({ type: "pageLeft" });
    store.close();
    serverAdapter.close();
    if (order === "after") {
      expect(abort).toHaveBeenCalledOnce();
      held.attempt(3).resolve(admittedAs("submission-a"));
      await settle();
    }
    expect(abort).toHaveBeenCalledTimes(2);
    await settle();
    expect(abort).toHaveBeenCalledTimes(2);
  },
);

test("leaving with nothing new since a Stop that has gone out aborts nothing more", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort, serverAdapter } = setup;
  store.dispatch(sendText("page-1"));
  store.dispatch({ type: "stopRequested" });
  held.attempt(0).resolve(admittedAs("submission-1"));
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  const pending = store.getState().stop;
  store.dispatch({ type: "pageLeft" });
  expect(store.getState().stop).toBe(pending);
  store.close();
  serverAdapter.close();
  await settle();
  expect(abort).toHaveBeenCalledOnce();
});

test("the person's abort failing after a leave with work of its own leaves the leave's Stop pending, and it still goes out", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort, serverAdapter, report } = setup;
  const aborts = heldAborts(setup);
  await retryAfterStop(held, setup);
  held.attempt(2).resolve(admittedAs("submission-1"));
  await settle();
  expect(abort).toHaveBeenCalledOnce();
  store.dispatch({ type: "pageLeft" });
  const leave = store.getState().stop;
  expect(leave).toMatchObject({ reason: "leave", state: "requested" });

  const late = abortFailure();
  aborts[0]?.reject(late);
  await settle();
  expect(report).toHaveBeenCalledWith(late);
  expect(store.getState().stop).toBe(leave);

  held.attempt(3).resolve(admittedAs("submission-a"));
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
  // The leave's own answer is the one that ends it.
  aborts[1]?.resolve({ aborted: false });
  await settle();
  expect(store.getState().stop).not.toMatchObject({ reason: "leave" });
  store.close();
  serverAdapter.close();
});

// A pressed Stop does not take a retry made after it as its target.

describe("a pressed Stop whose pending send loses both answers, with a retry made after it admitted", () => {
  test.each(["before", "after"] as const)(
    "does not stop the retry's reply, recorded %s the loss",
    async (order) => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, show, serverAdapter } = setup;
      await retryAfterStop(held, setup);
      const admitRetry = async () => {
        held.attempt(3).resolve(admittedAs("submission-a"));
        await settle();
        show(ownReplyRunning("submission-a"));
      };
      if (order === "before") await admitRetry();
      await loseBothAnswers(held, 2);
      if (order === "after") await admitRetry();
      await settle();
      expect(abort).not.toHaveBeenCalled();
      expect(store.getState().stop).toBeUndefined();
      // The retry's reply runs on, and the person may stop it.
      expect(mayStop(store.getState())).toBe(true);
      store.close();
      serverAdapter.close();
    },
  );

  test("still stops the reply known running when it was pressed, ending the retry's with it", async () => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, show, serverAdapter } = setup;
    store.dispatch(sendText("page-0"));
    await loseBothAnswers(held, 0);
    store.dispatch(sendText("page-1"));
    show(anotherReplyRunning);
    store.dispatch({ type: "stopRequested" });
    store.dispatch({ type: "sendRetried", messageId: "page-0" });
    held.attempt(3).resolve(admittedAs("submission-a"));
    await settle();
    show({
      ...anotherReplyRunning,
      messages: [
        ...anotherReplyRunning.messages,
        ...ownReplyRunning("submission-a").messages,
      ],
    });
    await loseBothAnswers(held, 2);
    expect(abort).toHaveBeenCalledOnce();
    expect(store.getState().stop).toMatchObject({
      submissionIds: ["submission-9"],
      reason: "user",
      state: "requested",
    });
    store.close();
    serverAdapter.close();
  });
});

// Leaving after a Stop the server answered with nothing running.

/** `submissionId`, settled in the record. */
const ownReplySettled = (submissionId: string): FlueConversationState => ({
  ...ownReplyRunning(submissionId),
  settlements: [{ submissionId, outcome: "aborted", timestamp: "t" }],
});

/**
 * `page-0` sent with both answers lost (attempts 0 and 1), then `page-1`
 * admitted as `submission-1` (attempt 2) and shown running; Stop pressed.
 */
const pressOverOwnReply = async (
  held: HeldSends,
  { store, show }: HeldStore,
) => {
  store.dispatch(sendText("page-0"));
  await loseBothAnswers(held, 0);
  store.dispatch(sendText("page-1"));
  held.attempt(2).resolve(admittedAs("submission-1"));
  await settle();
  show(ownReplyRunning("submission-1"));
  store.dispatch({ type: "stopRequested" });
};

/** As `session.end()` leaves. */
const leave = ({ store, serverAdapter }: HeldStore) => {
  store.dispatch({ type: "pageLeft" });
  store.close();
  serverAdapter.close();
};

test("leaving after this page's reply was answered with nothing running, before the record shows it settled, aborts nothing more", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort } = setup;
  const aborts = heldAborts(setup);
  await pressOverOwnReply(held, setup);
  expect(abort).toHaveBeenCalledOnce();
  aborts[0]?.resolve({ aborted: false });
  await settle();
  expect(store.getState().stop).toBeUndefined();

  leave(setup);
  await settle();
  expect(abort).toHaveBeenCalledOnce();
});

test.each([
  ["before", "after"],
  ["after", "before"],
] as const)(
  "a retry made %s the answer that nothing was running is still stopped on leaving, alone, admitted %s the leave",
  async (when, order) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort } = setup;
    const aborts = heldAborts(setup);
    await pressOverOwnReply(held, setup);
    const retry = () =>
      store.dispatch({ type: "sendRetried", messageId: "page-0" });
    if (when === "before") retry();
    aborts[0]?.resolve({ aborted: false });
    await settle();
    if (when === "after") retry();
    if (order === "before") {
      held.attempt(3).resolve(admittedAs("submission-a"));
      await settle();
    }
    expect(abort).toHaveBeenCalledOnce();

    leave(setup);
    if (order === "after") {
      await settle();
      expect(abort).toHaveBeenCalledOnce();
      held.attempt(3).resolve(admittedAs("submission-a"));
    }
    await settle();
    expect(abort).toHaveBeenCalledTimes(2);
    expect(store.getState().stop).toMatchObject({
      submissionIds: ["submission-a"],
      reason: "leave",
    });
    await settle();
    expect(abort).toHaveBeenCalledTimes(2);
  },
);

test("leaving after the person's abort failed still stops this page's reply", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort } = setup;
  const aborts = heldAborts(setup);
  await pressOverOwnReply(held, setup);
  aborts[0]?.reject(abortFailure());
  await settle();
  expect(store.getState().stop).toMatchObject({ state: "failed" });

  leave(setup);
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
  expect(store.getState().stop).toMatchObject({
    submissionIds: ["submission-1"],
    reason: "leave",
  });
});

test("Stop pressed again after nothing was running goes out, and leaving then aborts nothing more", async () => {
  const held = heldSends();
  const setup = storeOn(held.send);
  const { store, abort } = setup;
  const aborts = heldAborts(setup);
  await pressOverOwnReply(held, setup);
  aborts[0]?.resolve({ aborted: false });
  await settle();
  expect(mayStop(store.getState())).toBe(true);
  store.dispatch({ type: "stopRequested" });
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
  aborts[1]?.resolve({ aborted: false });
  await settle();

  leave(setup);
  await settle();
  expect(abort).toHaveBeenCalledTimes(2);
});

test.each([
  ["with no work since", false],
  ["with a retry admitted since", true],
])(
  "a reply answered with nothing running and then shown settled is forgotten, %s",
  async (_case, retried) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, show } = setup;
    const aborts = heldAborts(setup);
    await pressOverOwnReply(held, setup);
    aborts[0]?.resolve({ aborted: false });
    await settle();
    expect(store.getState().answeredNotRunning).toEqual(
      new Set(["submission-1"]),
    );
    if (retried) {
      store.dispatch({ type: "sendRetried", messageId: "page-0" });
      held.attempt(3).resolve(admittedAs("submission-a"));
      await settle();
    }
    show(ownReplySettled("submission-1"));
    expect(store.getState().answeredNotRunning).toEqual(new Set());

    leave(setup);
    await settle();
    expect(abort).toHaveBeenCalledTimes(retried ? 2 : 1);
  },
);

// A retry the server admits as the submission a Stop was answered had
// nothing running: leaving takes that answer as said of the retry too.

describe("a send unconfirmed, its submission shown running and answered with nothing running, then retried", () => {
  test.each([
    ["the same submission, before the leave", "submission-a", "before", 1],
    ["the same submission, after the leave", "submission-a", "after", 1],
    ["a new submission, before the leave", "submission-b", "before", 2],
    ["a new submission, after the leave", "submission-b", "after", 2],
  ] as const)(
    "is stopped on leaving only when admitted as %s",
    async (_case, retriedAs, order, aborts) => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, show } = setup;
      const answers = heldAborts(setup);
      store.dispatch(sendText("page-0"));
      await loseBothAnswers(held, 0);
      // The record shows the lost send's submission running.
      show(ownReplyRunning("submission-a"));
      store.dispatch({ type: "stopRequested" });
      expect(abort).toHaveBeenCalledOnce();
      answers[0]?.resolve({ aborted: false });
      await settle();
      expect(store.getState().stop).toBeUndefined();

      store.dispatch({ type: "sendRetried", messageId: "page-0" });
      const admit = async () => {
        held
          .attempt(2)
          .resolve({ ...admittedAs(retriedAs), deduplicated: true });
        await settle();
      };
      if (order === "before") await admit();
      leave(setup);
      if (order === "after") await admit();
      await settle();
      expect(abort).toHaveBeenCalledTimes(aborts);
      if (aborts === 1) expect(store.getState().stop).toBeUndefined();
      else {
        expect(store.getState().stop).toMatchObject({
          submissionIds: [retriedAs],
          reason: "leave",
        });
      }
    },
  );

  test("is still stopped when the person presses Stop again, whatever it is admitted as", async () => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, show, serverAdapter } = setup;
    const answers = heldAborts(setup);
    store.dispatch(sendText("page-0"));
    await loseBothAnswers(held, 0);
    show(ownReplyRunning("submission-a"));
    store.dispatch({ type: "stopRequested" });
    answers[0]?.resolve({ aborted: false });
    await settle();

    store.dispatch({ type: "sendRetried", messageId: "page-0" });
    store.dispatch({ type: "stopRequested" });
    held
      .attempt(2)
      .resolve({ ...admittedAs("submission-a"), deduplicated: true });
    await settle();
    expect(abort).toHaveBeenCalledTimes(2);
    expect(store.getState().stop).toMatchObject({
      submissionIds: ["submission-a"],
      reason: "user",
    });
    store.close();
    serverAdapter.close();
  });
});

// Leaving with the person's Stop of a submission still pending, a retry made
// after the press then admitted as that same submission: the pressed Stop
// holds it, whatever its abort's answer, unless that answer was a failure the
// page took in before it left.

describe("a send unconfirmed and its submission shown running when Stop is pressed, then retried and the page left", () => {
  test.each([
    [
      "answered with nothing running after the store closed",
      "submission-a",
      1,
      "after",
      false,
    ],
    [
      "answered with nothing running after the store closed",
      "submission-b",
      2,
      "after",
      false,
    ],
    [
      "answered as stopping before the leave",
      "submission-a",
      1,
      "before",
      true,
    ],
    ["still in flight", "submission-b", 2, "never", true],
    ["failed before the leave", "submission-a", 2, "before", "failed"],
    ["failed after the store closed", "submission-a", 2, "after", "failed"],
  ] as const)(
    "with the pressed abort %s, a retry admitted as %s makes %i aborts in all",
    async (_case, retriedAs, aborts, when, answer) => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, show, report } = setup;
      const answers = heldAborts(setup);
      store.dispatch(sendText("page-0"));
      await loseBothAnswers(held, 0);
      show(ownReplyRunning("submission-a"));
      store.dispatch({ type: "stopRequested" });
      expect(abort).toHaveBeenCalledOnce();
      store.dispatch({ type: "sendRetried", messageId: "page-0" });

      const failure = abortFailure();
      const deliver = async () => {
        if (answer === "failed") answers[0]?.reject(failure);
        else answers[0]?.resolve({ aborted: answer });
        await settle();
      };
      if (when === "before") await deliver();
      leave(setup);
      if (when === "after") await deliver();
      held.attempt(2).resolve({
        ...admittedAs(retriedAs),
        deduplicated: retriedAs === "submission-a",
      });
      await settle();
      await settle();
      expect(abort).toHaveBeenCalledTimes(aborts);
      // The host hears of a failed abort once, before or after the close.
      expect(
        report.mock.calls.filter(([error]) => error === failure),
      ).toHaveLength(answer === "failed" ? 1 : 0);
    },
  );
});

// Following again after Flue's own observation gave up on an error.

/**
 * Flue's own client over a conversation server the test breaks: while
 * `failing` names a read, that read is answered 400, which the observation
 * does not try again. `requests` names each request in order.
 */
const flueServer = (failing?: "history" | "updates") => {
  const server = {
    failing,
    aborted: true,
    messages: [] as FlueConversationState["messages"],
    requests: [] as string[],
    /** Ends the updates read that is open with a 400. */
    cutUpdates: () => {},
  };
  const rejected = () => Response.json({ error: {} }, { status: 400 });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname, searchParams } = new URL(request.url);
    const kind =
      request.method === "GET"
        ? (searchParams.get("view") ?? "")
        : pathname.endsWith("/abort")
          ? "abort"
          : "send";
    server.requests.push(kind);
    if (kind === "abort") return Response.json({ aborted: server.aborted });
    if (kind === "send") {
      return Response.json(admittedAs("submission-1"), { status: 202 });
    }
    if (server.failing === kind) return rejected();
    if (kind === "history") {
      return Response.json({
        ...emptyRecord,
        messages: server.messages,
        offset: "0",
      });
    }
    return new Promise((resolve, reject) => {
      server.cutUpdates = () => resolve(rejected());
      request.signal.addEventListener("abort", () =>
        reject(request.signal.reason),
      );
    });
  };
  const serverAdapter = serverAdapterFor(
    createFlueClient({
      url: "http://brunch.test/agents/petrinaut/instance",
      fetch,
    }),
    { liveToolStream: { headers: {}, fetch: () => new Promise(() => {}) } },
  );
  const tools = { runsInBrowser: () => false };
  const store = createSessionStore<PetrinautSubmissionContext>({
    serverAdapter,
    tools,
    execute: async () => undefined,
    restoreDraft: () => {},
    report: () => {},
  });
  const source = sourceFromStore(store, {
    tools,
    newMessageId: () => "page-1",
  });
  return {
    server,
    store,
    source,
    phase: () => store.getState().observation.phase,
    shown: () => source.getView().messages.map(({ id }) => id),
    close: () => {
      store.close();
      serverAdapter.close();
    },
  };
};

/** Long enough for a read that is tried again at once, as a spin would. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 50));

const replyShown = ownReplyRunning("submission-1").messages;

test("a send admitted after the observation gave up is followed again, sent once", async () => {
  const { server, source, phase, shown, close } = flueServer("updates");
  await vi.waitFor(() => expect(phase()).toBe("error"));
  await quiet();
  expect(server.requests).toEqual(["history", "updates"]);
  expect(source.getView().outOfDate).toBe("failed");

  server.failing = undefined;
  server.messages = replyShown;
  source.actions.send({ text: "Read the net." });
  await vi.waitFor(() => expect(shown()).toEqual(["user-submission-1"]));
  await vi.waitFor(() => expect(phase()).toBe("live"));
  expect(source.getView().outOfDate).toBe(false);
  await quiet();
  expect(server.requests).toEqual([
    "history",
    "updates",
    "send",
    "history",
    "updates",
  ]);
  close();
});

describe.each([
  ["had work to stop", true],
  ["had nothing to stop", false],
])("a Stop the server says it %s", (_case, aborted) => {
  test("follows again an observation that gave up after the send was admitted", async () => {
    const { server, source, phase, shown, close } = flueServer();
    server.aborted = aborted;
    await vi.waitFor(() => expect(server.requests).toHaveLength(2));
    source.actions.send({ text: "Read the net." });
    await vi.waitFor(() => expect(server.requests).toHaveLength(3));
    server.cutUpdates();
    await vi.waitFor(() => expect(phase()).toBe("error"));
    expect(shown()).toEqual(["page-1"]);

    server.messages = replyShown;
    source.actions.stop();
    await vi.waitFor(() => expect(shown()).toEqual(["user-submission-1"]));
    await vi.waitFor(() => expect(phase()).toBe("live"));
    await quiet();
    expect(server.requests).toEqual([
      "history",
      "updates",
      "send",
      "abort",
      "history",
      "updates",
    ]);
    close();
  });

  test("reads nothing more while the observation is live", async () => {
    const { server, source, phase, close } = flueServer();
    server.aborted = aborted;
    await vi.waitFor(() => expect(server.requests).toHaveLength(2));
    source.actions.send({ text: "Read the net." });
    await vi.waitFor(() => expect(server.requests).toHaveLength(3));
    source.actions.stop();
    await quiet();
    source.actions.reconnect();
    await quiet();
    expect(phase()).toBe("live");
    expect(server.requests).toEqual(["history", "updates", "send", "abort"]);
    close();
  });
});

test("a send admitted while history can't be read stays shown until Reconnect reads it, one read per press", async () => {
  const { server, source, phase, shown, close } = flueServer("history");
  await vi.waitFor(() => expect(phase()).toBe("error"));
  expect(source.getView().outOfDate).toBe(false);

  source.actions.send({ text: "Read the net." });
  await vi.waitFor(() => expect(source.getView().outOfDate).toBe("unreceived"));
  await quiet();
  expect(server.requests).toEqual(["history", "send", "history"]);

  source.actions.reconnect();
  await quiet();
  expect(source.getView().outOfDate).toBe("unreceived");
  expect(shown()).toEqual(["page-1"]);
  expect(server.requests).toEqual(["history", "send", "history", "history"]);

  // The server recovers: nothing is read until the person asks.
  server.failing = undefined;
  server.messages = replyShown;
  await quiet();
  expect(server.requests).toHaveLength(4);
  source.actions.reconnect();
  await vi.waitFor(() => expect(shown()).toEqual(["user-submission-1"]));
  await vi.waitFor(() => expect(phase()).toBe("live"));
  expect(source.getView().outOfDate).toBe(false);
  expect(server.requests.filter((kind) => kind === "send")).toHaveLength(1);
  close();
});

test("a closed session is never followed again, by a Stop still finishing or by Reconnect", async () => {
  const { server, store, source, phase, close } = flueServer("updates");
  await vi.waitFor(() => expect(phase()).toBe("error"));
  source.actions.send({ text: "Read the net." });
  await vi.waitFor(() => expect(server.requests).toHaveLength(5));
  await vi.waitFor(() => expect(phase()).toBe("error"));
  store.dispatch({ type: "pageLeft" });
  close();
  source.actions.reconnect();
  await quiet();
  expect(server.requests.slice(5)).toEqual(["abort"]);
});
