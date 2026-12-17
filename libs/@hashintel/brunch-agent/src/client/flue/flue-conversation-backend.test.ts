import { FlueApiError } from "@flue/sdk";
import { describe, expect, test, vi } from "vitest";

import { createConversationStore } from "../conversation/conversation-store";
import { ConversationSendRefusal } from "../conversation/send-refusal";
import { createFlueConversationBackend } from "./flue-conversation-backend";

import type { ConversationSend } from "../conversation/reduce-conversation";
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

const backendFor = (client: FlueClient) =>
  createFlueConversationBackend({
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
  });

const send: ConversationSend<PetrinautSubmissionContext> = {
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
  expect(error).toBeInstanceOf(ConversationSendRefusal);
  return error as ConversationSendRefusal;
};

test("a send resolves on admission with its submission, under the chat transport's delivery key", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const backend = backendFor(client);
  await expect(backend.submit(send)).resolves.toEqual({
    submissionId: "submission-1",
  });
  expect(clientSend).toHaveBeenCalledWith({
    idempotencyKey: "ai-sdk:user:page-1",
    message: { kind: "user", body: "Read the net." },
    initialData: {
      binding: { conversationId: "conversation-1", documentId: "document-1" },
    },
  });
  backend.close();
});

test("a send refused before admission is not admitted", async () => {
  const { client } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  const refusal = await refusalOf(backendFor(client).submit(send));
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
  const refusal = await refusalOf(backendFor(client).submit(send));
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
  await expect(backendFor(client).submit(send)).resolves.toEqual({
    submissionId: "submission-0",
  });
});

test("a send whose delivery key would pass the server's limit is never sent", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const refusal = await refusalOf(
    backendFor(client).submit({ ...send, messageId: "x".repeat(250) }),
  );
  expect(refusal.reason).toBe("not-admitted");
  expect(clientSend).not.toHaveBeenCalled();
});

test.each(["absent", "loading"] as const)(
  "an admission refreshes the observation once while it holds no record (%s)",
  async (phase) => {
    const { client, refresh } = fakeClient(phase, admitted);
    await backendFor(client).submit(send);
    expect(refresh).toHaveBeenCalledOnce();
  },
);

test("an admission does not refresh an observation that holds a record", async () => {
  const { client, refresh } = fakeClient("live", admitted, {
    conversationId: "conversation-1",
    messages: [],
    settlements: [],
  });
  await backendFor(client).submit(send);
  expect(refresh).not.toHaveBeenCalled();
});

test("a refused send does not refresh the observation", async () => {
  const { client, refresh } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  await refusalOf(backendFor(client).submit(send));
  expect(refresh).not.toHaveBeenCalled();
});

const wanted = { stillWanted: () => true };

test.each([
  [true, "stop-requested"],
  [false, "already-settled"],
] as const)(
  "a Stop is Flue's abort, answered %s as %s",
  async (aborted, result) => {
    const { client, abort } = fakeClient("live", admitted);
    abort.mockResolvedValueOnce({ aborted });
    await expect(backendFor(client).stop("submission-1", wanted)).resolves.toBe(
      result,
    );
    expect(abort).toHaveBeenCalledOnce();
  },
);

test("a Stop no longer wanted when it would go out is withdrawn without an abort", async () => {
  const { client, abort } = fakeClient("live", admitted);
  await expect(
    backendFor(client).stop("submission-1", { stillWanted: () => false }),
  ).resolves.toBe("withdrawn");
  expect(abort).not.toHaveBeenCalled();
});

test("a Stop checks it is still wanted just before the abort, without waiting for a send still being admitted", async () => {
  const { client, abort } = fakeClient("live", () => new Promise(() => {}));
  const backend = backendFor(client);
  void backend.submit(send);
  const checks: number[] = [];
  const stopped = backend.stop("submission-1", {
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
  await expect(backendFor(client).stop("submission-1", wanted)).rejects.toBe(
    failure,
  );
});

// A Stop through the real store and this backend.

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

/** A store on this backend, over a record that starts empty. */
const storeOn = (send: FlueClient["send"]) => {
  const fake = fakeClient("live", send, {
    conversationId: "conversation-1",
    messages: [],
    settlements: [],
  });
  const backend = backendFor(fake.client);
  const report = vi.fn<(error: unknown) => void>();
  const store = createConversationStore<PetrinautSubmissionContext>({
    backend,
    tools: { runsInBrowser: () => false },
    execute: async () => undefined,
    restoreDraft: () => {},
    report,
  });
  return { ...fake, backend, store, report };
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
    const { store, abort, show, send, backend } = storeOn(held.send);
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
    backend.close();
  },
);

test("a Stop does not wait for a retry the person clicks after it, even under the retried send's key", async () => {
  const held = heldSends();
  const { store, abort, show, send, backend } = storeOn(held.send);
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
  backend.close();
});

test("a Stop waiting for a pending send finishes after the store closes, through the send's repeat, with one abort", async () => {
  const held = heldSends();
  const { store, abort, show, send, backend, report } = storeOn(held.send);
  store.dispatch(sendText("page-1"));
  show(anotherReplyRunning);
  store.dispatch({ type: "stopRequested" });
  store.close();
  backend.close();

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

describe.each([
  ["a pressed Stop", { type: "stopRequested" }],
  ["leaving", { type: "pageLeft" }],
] as const)(
  "%s, with two sends pending and nothing recorded",
  (_case, press) => {
    test.each(["before", "after"] as const)(
      "aborts once when the send the other loses its answers is admitted %s that loss",
      async (order) => {
        const held = heldSends();
        const setup = storeOn(held.send);
        const { store, abort, backend } = setup;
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
          store
            .getState()
            .sends.find(({ messageId }) => messageId === "page-0"),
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
        backend.close();
      },
    );

    test("aborts nothing and leaves nothing pending when neither send is admitted", async () => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, backend } = setup;
      await twoSendsPending(held, setup);
      store.dispatch(press);
      await loseBothAnswers(held, 3);
      held.attempt(2).reject(notAdmitted());
      await settle();
      expect(store.getState().sends.map(({ messageId }) => messageId)).toEqual([
        "page-0",
      ]);
      expect(store.getState().stop).toBeUndefined();
      expect(abort).not.toHaveBeenCalled();
      store.close();
      backend.close();
    });

    test("does not follow a retry made after it, even under the same delivery key", async () => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, send, backend } = setup;
      await twoSendsPending(held, setup);
      store.dispatch(press);
      await loseBothAnswers(held, 3);
      // Retried after the press: a send of its own, never awaited.
      store.dispatch({ type: "sendRetried", messageId: "page-0" });
      expect(send.mock.calls.at(-1)?.[0].idempotencyKey).toBe(
        send.mock.calls[0]?.[0].idempotencyKey,
      );
      held.attempt(2).reject(notAdmitted());
      await settle();
      expect(store.getState().stop).toBeUndefined();

      held
        .attempt(held.attempts.length - 1)
        .resolve(admittedAs("submission-1"));
      await settle();
      expect(abort).not.toHaveBeenCalled();
      store.close();
      backend.close();
    });

    test("still aborts once after the store closes, when the surviving send is admitted", async () => {
      const held = heldSends();
      const setup = storeOn(held.send);
      const { store, abort, backend } = setup;
      await twoSendsPending(held, setup);
      store.dispatch(press);
      store.close();
      backend.close();

      await loseBothAnswers(held, 3);
      expect(abort).not.toHaveBeenCalled();
      held.attempt(2).resolve(admittedAs("submission-1"));
      await settle();
      expect(abort).toHaveBeenCalledOnce();
      await settle();
      expect(abort).toHaveBeenCalledOnce();
    });
  },
);

test.each(["before", "after"] as const)(
  "a pressed Stop whose running reply settles first still aborts once for a send pending at the press, admitted %s the settlement",
  async (order) => {
    const held = heldSends();
    const setup = storeOn(held.send);
    const { store, abort, show, backend } = setup;
    await twoSendsPending(held, setup);
    show(anotherReplyRunning);
    store.dispatch({ type: "stopRequested" });
    expect(store.getState().stop).toMatchObject({ state: "requested" });

    if (order === "before") {
      held.attempt(2).resolve(admittedAs("submission-1"));
      await settle();
    }
    show(anotherReplySettled);
    expect(store.getState().stop).toMatchObject({ state: "requested" });
    await loseBothAnswers(held, 3);
    if (order === "after") {
      expect(abort).not.toHaveBeenCalled();
      held.attempt(2).resolve(admittedAs("submission-1"));
      await settle();
    }
    expect(abort).toHaveBeenCalledOnce();
    expect(store.getState().stop).toMatchObject({
      submissionIds: ["submission-1"],
      state: "requested",
    });
    store.close();
    backend.close();
  },
);

test.each([
  ["unconfirmed, moves to the reply the record shows running", 1],
  ["proved not admitted, ends without an abort", 0],
] as const)(
  "a pressed Stop whose only pending send ends %s",
  async (_case, aborts) => {
    const held = heldSends();
    const { store, abort, show, backend } = storeOn(held.send);
    store.dispatch(sendText("page-1"));
    store.dispatch({ type: "stopRequested" });
    show(anotherReplyRunning);
    if (aborts === 1) await loseBothAnswers(held, 0);
    else {
      held.attempt(0).reject(notAdmitted());
      await settle();
    }
    expect(abort).toHaveBeenCalledTimes(aborts);
    expect(store.getState().stop?.state).toBe(
      aborts === 1 ? "requested" : undefined,
    );
    store.close();
    backend.close();
  },
);
