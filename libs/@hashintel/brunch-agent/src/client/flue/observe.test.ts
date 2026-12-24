import { beforeEach, expect, expectTypeOf, test, vi } from "vitest";

import { liveToolRetainedEvents } from "@local/flue-aisdk-transport";

import { issuedCanonicalCallsFromHistory } from "../hosts/petrinaut/brunch-petrinaut-tools";
import { foldLedgerHistory } from "../ui/ledger/history";
import { observeFlue } from "./observe";

import type { resolveDraftAuthorityFromHistory } from "../ui/cards/draft-experiment/draft-experiment-card";
import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";
import type { LiveToolEvent } from "@local/flue-aisdk-transport";

type Observation = ReturnType<FlueClient["observe"]>;

/** Each text `parsePartialJson` was given, and a hold the test may put on every parse. */
const parses = vi.hoisted(() => ({
  texts: [] as (string | undefined)[],
  hold: undefined as Promise<void> | undefined,
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    parsePartialJson: async (text: string | undefined) => {
      parses.texts.push(text);
      await parses.hold;
      return actual.parsePartialJson(text);
    },
  };
});

beforeEach(() => {
  parses.texts = [];
  parses.hold = undefined;
});

/** Holds every parse until the returned release is called. */
const holdParses = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  parses.hold = promise;
  return () => {
    if (parses.hold === promise) parses.hold = undefined;
    resolve();
  };
};

const conversationUrl = "http://brunch.test/agents/petrinaut/instance";

/**
 * A Flue client whose observation shows what the test sets, and closes as
 * Flue's does: once, showing itself closed to its listeners, then dropping
 * them. It offers no other read of the conversation.
 */
const fakeClient = () => {
  let snapshot: AgentConversationObservationSnapshot = {
    conversation: undefined,
    offset: undefined,
    phase: "loading",
    error: undefined,
  };
  const listeners = new Set<() => void>();
  const publish = (next: AgentConversationObservationSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const observation = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () => {},
    close: () => {
      if (snapshot.phase === "closed") return;
      publish({ ...snapshot, phase: "closed" });
      listeners.clear();
    },
  } as unknown as Observation;
  const observe = vi.fn(() => observation);
  const client = {
    url: conversationUrl,
    observe,
  } as unknown as FlueClient;
  const show = (conversation: FlueConversationState) =>
    publish({ ...snapshot, phase: "live", conversation });
  const showAbsent = () =>
    publish({ ...snapshot, phase: "absent", conversation: undefined });
  return { client, observe, show, showAbsent, sdkSnapshot: () => snapshot };
};

/** One request to the live channel, whose response body the test writes, ends or cuts. */
type LiveRequest = {
  readonly submissionId: string | null;
  readonly signal: AbortSignal;
  readonly send: (event: LiveToolEvent) => void;
  /** Writes `events` in one chunk of the response body. */
  readonly sendTogether: (events: readonly LiveToolEvent[]) => void;
  readonly end: () => void;
  readonly cut: () => void;
};

/** A `fetch` for the live channel that hands each request to the test. */
const fakeLiveChannel = () => {
  const requests: LiveRequest[] = [];
  const encoder = new TextEncoder();
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start: (streamController) => {
        controller = streamController;
      },
    });
    requests.push({
      submissionId: new URL(request.url).searchParams.get("submissionId"),
      signal: init?.signal ?? request.signal,
      send: (event) =>
        controller?.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        ),
      sendTogether: (events) =>
        controller?.enqueue(
          encoder.encode(
            events
              .map((event) => `data: ${JSON.stringify(event)}\n\n`)
              .join(""),
          ),
        ),
      end: () => controller?.close(),
      cut: () => controller?.error(new TypeError("terminated")),
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  });
  return { fetch, requests };
};

const requestAt = (
  channel: ReturnType<typeof fakeLiveChannel>,
  index: number,
): LiveRequest => {
  const request = channel.requests[index];
  if (request === undefined) throw new Error(`No live request ${index}.`);
  return request;
};

const running = (settled: readonly string[] = []): FlueConversationState => ({
  conversationId: "conversation-1",
  messages: [
    {
      id: "user-1",
      role: "user",
      purpose: "user",
      display: "visible",
      submissionId: "submission-1",
      parts: [{ type: "text", text: "Add a place.", state: "done" }],
    },
  ],
  settlements: settled.map((submissionId) => ({
    submissionId,
    outcome: "completed",
    timestamp: "t",
  })),
});

const correlation = (sequence: number) => ({
  v: 1 as const,
  instanceId: "instance",
  sequence,
  submissionId: "submission-1",
  turnId: "turn-1",
});

const inputStart = (
  sequence: number,
  toolCallId = "call-1",
  toolName = "addPlace",
): LiveToolEvent => ({
  ...correlation(sequence),
  kind: "tool-input-start",
  toolCallId,
  toolName,
});

const inputDelta = (
  sequence: number,
  inputTextDelta: string,
  toolCallId = "call-1",
  toolName = "addPlace",
): LiveToolEvent => ({
  ...correlation(sequence),
  kind: "tool-input-delta",
  toolCallId,
  toolName,
  inputTextDelta,
});

const submissionFinished = (sequence: number): LiveToolEvent => ({
  v: 1,
  instanceId: "instance",
  sequence,
  submissionId: "submission-1",
  kind: "submission-finished",
  outcome: "completed",
});

const idle = () => new Promise((resolve) => setTimeout(resolve, 10));

const secondSubmissionMessage: FlueConversationState["messages"][number] = {
  id: "user-2",
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId: "submission-2",
  parts: [{ type: "text", text: "Again.", state: "done" }],
};

/**
 * An observation of one running submission, and a driver for its live
 * channel: `stream(index)` waits for the request at `index`, `reopened(stream)`
 * cuts `stream` and waits for the next, and `staysClosed(stream, events)` gives
 * `events`, cuts and expects no new request.
 */
const attached = async (conversation = running()) => {
  const { client, observe, show, sdkSnapshot } = fakeClient();
  const channel = fakeLiveChannel();
  const onError = vi.fn();
  const observation = observeFlue({
    client,
    liveToolStream: { fetch: channel.fetch, headers: {}, onError },
    tools: { clientToolNames: new Set() },
  });
  const inputText = () =>
    observation.getSnapshot().liveToolInputs.map((input) => input.inputText);
  const stream = async (index: number) => {
    await vi.waitFor(() => expect(channel.requests).toHaveLength(index + 1));
    return requestAt(channel, index);
  };
  const give = (request: LiveRequest, events: readonly LiveToolEvent[]) => {
    for (const event of events) request.send(event);
  };
  const reopened = (request: LiveRequest) => {
    const next = channel.requests.length;
    request.cut();
    return stream(next);
  };
  const staysClosed = async (
    request: LiveRequest,
    events: readonly LiveToolEvent[],
  ) => {
    const requests = channel.requests.length;
    give(request, events);
    await idle();
    request.cut();
    await idle();
    expect(channel.requests).toHaveLength(requests);
  };
  show(conversation);
  return {
    observation,
    observe,
    sdkSnapshot,
    show,
    channel,
    onError,
    inputText,
    stream,
    give,
    reopened,
    staysClosed,
  };
};

test("a live stream cut after a new event is reopened at once, and its replay adds nothing twice", async () => {
  const { observation, onError, inputText, stream, give, reopened } =
    await attached();
  const first = await stream(0);
  give(first, [inputStart(1), inputDelta(2, '{"name":')]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  const second = await reopened(first);
  expect(onError).toHaveBeenCalledOnce();
  expect(second.submissionId).toBe("submission-1");
  // The server replays what it kept, then goes on.
  give(second, [
    inputStart(1),
    inputDelta(2, '{"name":'),
    inputDelta(3, '"Queue"}'),
  ]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));
  observation.close();
});

test("a live stream that ends with nothing new waits for the next change to the observation to reopen", async () => {
  const { observation, show, channel, onError, stream } = await attached();
  (await stream(0)).end();
  await idle();
  expect(channel.requests).toHaveLength(1);

  show(running());
  await stream(1);
  expect(onError).not.toHaveBeenCalled();
  observation.close();
});

test("a live stream that says its submission finished is not reopened while the record catches up", async () => {
  const { observation, show, channel, stream, give } = await attached();
  const first = await stream(0);
  give(first, [inputStart(1), submissionFinished(2)]);
  first.end();
  await idle();
  show(running());
  await idle();
  expect(channel.requests).toHaveLength(1);
  observation.close();
});

test("a live stream is closed and forgotten once its submission settles, and closing the observation closes every stream", async () => {
  const { observation, show, channel, stream } = await attached();
  const settledStream = await stream(0);
  show(running(["submission-1"]));
  expect(settledStream.signal.aborted).toBe(true);
  show(running(["submission-1"]));
  await idle();
  expect(channel.requests).toHaveLength(1);

  // A second submission's stream, open when the observation closes.
  show({
    ...running(["submission-1"]),
    messages: [...running().messages, secondSubmissionMessage],
  });
  const open = await stream(1);
  expect(open.submissionId).toBe("submission-2");
  observation.close();
  expect(open.signal.aborted).toBe(true);
});

test("a reopened stream whose replay starts after the old prefix hides the call's input instead of joining the two", async () => {
  const { observation, inputText, stream, give, reopened } = await attached();
  const first = await stream(0);
  give(first, [inputStart(1), inputDelta(2, '{"name":')]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  // The server no longer keeps the call's start, nor the delta at 3.
  give(await reopened(first), [inputDelta(4, "}")]);
  await vi.waitFor(() => expect(inputText()).toEqual([]));
  await idle();
  expect(inputText()).toEqual([]);
  observation.close();
});

test("a first attach whose replay starts mid-call shows no input for that call", async () => {
  const { observation, inputText, stream, give } = await attached();
  // An event the observation shows after the orphan delta, so the delta has had its turn.
  give(await stream(0), [inputDelta(30, '"Queue"}'), inputStart(31, "call-2")]);
  await vi.waitFor(() => expect(inputText()).toEqual([""]));
  observation.close();
});

test("a reopened stream whose server counter started again still replays a call in full", async () => {
  const { observation, inputText, stream, give, reopened } = await attached();
  const first = await stream(0);
  give(first, [inputStart(10), inputDelta(11, '{"name":')]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  give(await reopened(first), [
    inputStart(0),
    inputDelta(1, '{"name":'),
    inputDelta(2, '"Queue"}'),
  ]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));
  observation.close();
});

test("a reopened stream that only replays what the observation took is not reopened again at once", async () => {
  const { observation, inputText, stream, give, reopened, staysClosed } =
    await attached();
  const first = await stream(0);
  give(first, [inputStart(1), inputDelta(2, '{"name":')]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  await staysClosed(await reopened(first), [
    inputStart(1),
    inputDelta(2, '{"name":'),
  ]);
  expect(inputText()).toEqual(['{"name":']);
  observation.close();
});

test("a stream that gives new events after the server's counter started again is reopened at once, and its identical replay is not", async () => {
  const {
    observation,
    channel,
    inputText,
    stream,
    give,
    reopened,
    staysClosed,
  } = await attached();
  const first = await stream(0);
  give(first, [
    inputStart(20),
    inputDelta(21, '{"name":'),
    inputDelta(22, '"Queue"}'),
  ]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));

  // The server forgot the conversation and numbers from zero: a new call.
  const renumbered = [
    inputStart(0, "call-2"),
    inputDelta(1, '{"name":', "call-2"),
  ];
  const second = await reopened(first);
  give(second, renumbered);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  // No change to the record: the new events alone reopen the stream.
  await staysClosed(await reopened(second), renumbered);
  expect(channel.requests).toHaveLength(3);
  expect(inputText()).toEqual(['{"name":']);
  observation.close();
});

test("a reopened stream whose replay is cut short or empty gives nothing new, whatever its sequences", async () => {
  const { observation, show, channel, stream, give, reopened, staysClosed } =
    await attached();
  const first = await stream(0);
  give(first, [
    inputStart(5),
    inputDelta(6, '{"name":'),
    inputDelta(7, '"Queue"}'),
  ]);
  await idle();

  // A replay of the earlier part of what the observation took, cut short.
  await staysClosed(await reopened(first), [
    inputStart(5),
    inputDelta(6, '{"name":'),
  ]);

  show(running());
  await staysClosed(await stream(2), []);
  expect(channel.requests).toHaveLength(3);
  observation.close();
});

test("what one submission's stream gave does not make another's events old", async () => {
  const { observation, channel, stream, give, reopened } = await attached({
    ...running(),
    messages: [...running().messages, secondSubmissionMessage],
  });
  const secondSubmission = await stream(1);
  give(requestAt(channel, 0), [{ ...correlation(3), kind: "turn-finished" }]);
  await idle();

  expect(secondSubmission.submissionId).toBe("submission-2");
  give(secondSubmission, [
    { ...correlation(3), submissionId: "submission-2", kind: "turn-finished" },
  ]);
  await idle();
  expect((await reopened(secondSubmission)).submissionId).toBe("submission-2");
  observation.close();
});

test("a stream that gives a call's events again at the same sequences but with other content is reopened at once, and its replay is not", async () => {
  const { observation, show, inputText, stream, give, reopened, staysClosed } =
    await attached();
  const first = await stream(0);
  give(first, [inputStart(0), inputDelta(1, '{"name":')]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  // The server forgot the conversation; the same call and sequences, other input.
  const relabelled = [inputStart(0), inputDelta(1, '{"label":')];
  const second = await reopened(first);
  give(second, relabelled);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"label":']));

  await staysClosed(await reopened(second), relabelled);

  show(running());
  // A replay cut short after its first event.
  await staysClosed(await stream(3), [inputStart(0)]);
  expect(inputText()).toEqual([""]);
  observation.close();
});

test("an event a replay gives again counts as given last, so a full window's replay after the server numbered again is not new", async () => {
  const { observation, show, channel, stream, give, reopened, staysClosed } =
    await attached();
  // A whole window: the call's start, then deltas to the window's end.
  const first = await stream(0);
  give(first, [
    inputStart(0),
    ...Array.from({ length: liveToolRetainedEvents - 1 }, (_, index) =>
      inputDelta(index + 1, "a"),
    ),
  ]);
  await idle();

  // The server forgot the conversation: the same start, then another delta.
  const renumbered = [inputStart(0), inputDelta(1, "b")];
  const second = await reopened(first);
  give(second, renumbered);
  await idle();

  await staysClosed(await reopened(second), renumbered);

  show(running());
  // A replay cut short after its first event.
  await staysClosed(await stream(3), [inputStart(0)]);
  expect(channel.requests).toHaveLength(4);
  observation.close();
});

/** An assistant reply to `submission-1` holding `parts`. */
const reply = (
  id: string,
  parts: FlueConversationState["messages"][number]["parts"],
): FlueConversationState["messages"][number] => ({
  id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId: "submission-1",
  parts,
});

/** A net change the record holds, run and reported by the browser. */
const recordedRemoval = reply("reply-1", [
  {
    type: "dynamic-tool",
    toolCallId: "call-remove",
    toolName: "removePlace",
    state: "output-available",
    input: { placeId: "place-1" },
    output: { brunchBrowserResult: true, output: { applied: true } },
  },
]);

/** An advisory Flue keeps but never shows. */
const hiddenAdvisory: FlueConversationState["messages"][number] = {
  id: "advisory-1",
  role: "system",
  purpose: "advisory",
  display: "hidden",
  submissionId: "submission-1",
  parts: [{ type: "text", text: "The stream continued.", state: "done" }],
};

/** A Ledger commit the server accepted and recorded. */
const acceptedCommit = reply("reply-2", [
  {
    type: "dynamic-tool",
    toolCallId: "commit-1",
    toolName: "ledger_commit",
    state: "output-available",
    input: {
      entries: [
        [
          "entity/create",
          {
            name: "Reservoir",
            kind: "resource",
            origin: "stated",
            status: "confirmed",
          },
        ],
      ],
    },
    output: {
      status: "recorded",
      commitId: "commit-1",
      revision: 1,
      ids: ["e1"],
    },
  },
]);

test("the committed read is the observation's own snapshot: no live input, every part and message as recorded, unchanged by live input alone", async () => {
  const withRemoval: FlueConversationState = {
    ...running(),
    messages: [...running().messages, recordedRemoval, hiddenAdvisory],
  };
  const { observation, observe, sdkSnapshot, show, stream, give, inputText } =
    await attached(withRemoval);
  const committedListener = vi.fn();
  observation.committed.subscribe(committedListener);
  const before = observation.committed.getSnapshot();
  expect(before).toMatchObject({
    phase: sdkSnapshot().phase,
    messages: withRemoval.messages,
  });

  // A Ledger commit the model is still writing: the live channel alone shows it.
  give(await stream(0), [
    inputStart(1, "commit-1", "ledger_commit"),
    inputDelta(2, '{"entries":[', "commit-1", "ledger_commit"),
  ]);
  await vi.waitFor(() => expect(inputText()).toEqual(['{"entries":[']));
  expect(
    observation
      .getSnapshot()
      .record?.messages.flatMap((message) => message.parts)
      .filter((part) => "toolCallId" in part && part.toolCallId === "commit-1"),
  ).toEqual([expect.objectContaining({ state: "input-streaming" })]);

  expect(committedListener).not.toHaveBeenCalled();
  expect(observation.committed.getSnapshot()).toBe(before);
  const committedMessages = before.messages;
  if (committedMessages === undefined)
    throw new Error("Nothing was committed.");
  // The record as held: its hidden advisory, and the browser call's part as Flue's, not the view's.
  expect(committedMessages).toEqual(withRemoval.messages);
  expect(
    observation
      .getSnapshot()
      .record?.messages.flatMap((message) => message.parts)
      .find((part) => "toolCallId" in part && part.toolCallId === "call-remove")
      ?.type,
  ).toBe("tool-removePlace");
  expect(foldLedgerHistory(committedMessages).activityIdentities).toEqual([]);
  // The host readers take it as it is.
  const committed = { messages: committedMessages };
  const replay = await issuedCanonicalCallsFromHistory({ snapshot: committed });
  expect([...replay.calls.keys()]).toEqual(["call-remove"]);
  expectTypeOf(committed).toExtend<
    Parameters<typeof resolveDraftAuthorityFromHistory>[0]
  >();

  // The server records the commit: one change, and the commit once.
  const withCommit = {
    ...withRemoval,
    messages: [...withRemoval.messages, acceptedCommit],
  };
  show(withCommit);
  expect(committedListener).toHaveBeenCalledOnce();
  const after = observation.committed.getSnapshot();
  expect(after).not.toBe(before);
  expect(observation.committed.getSnapshot()).toBe(after);
  expect(after.messages).toBe(withCommit.messages);
  expect(foldLedgerHistory(after.messages ?? []).activityIdentities).toEqual([
    "commit-1",
  ]);
  expect(observe).toHaveBeenCalledOnce();
  observation.close();
});

test("the committed read tells a first read in flight from a conversation the server lacks, and both from one that holds no commit", () => {
  const { client, showAbsent, show } = fakeClient();
  const observation = observeFlue({
    client,
    liveToolStream: { fetch: vi.fn<typeof fetch>(), headers: {} },
    tools: { clientToolNames: new Set() },
  });
  const phases: unknown[] = [];
  observation.committed.subscribe(() => {
    const { phase, messages } = observation.committed.getSnapshot();
    phases.push([phase, messages?.length]);
  });
  expect(observation.committed.getSnapshot()).toMatchObject({
    phase: "loading",
    messages: undefined,
  });
  showAbsent();
  show({ conversationId: "conversation-1", messages: [], settlements: [] });
  observation.close();
  expect(phases).toEqual([
    ["absent", undefined],
    ["live", 0],
    ["closed", 0],
  ]);
});

test("closing the observation ends its committed read: its readers see it closed once, then nothing", async () => {
  const { observation, show, observe } = await attached();
  const committedListener = vi.fn();
  observation.committed.subscribe(committedListener);
  observation.close();
  expect(committedListener).toHaveBeenCalledOnce();
  expect(observation.committed.getSnapshot().phase).toBe("closed");
  show(running());
  observation.close();
  const late = vi.fn();
  observation.committed.subscribe(late);
  expect(committedListener).toHaveBeenCalledOnce();
  expect(late).not.toHaveBeenCalled();
  expect(observe).toHaveBeenCalledOnce();
});

test("deltas that arrive while a parse runs are parsed once more at their latest, and shown once, not once each", async () => {
  const { observation, stream, give } = await attached();
  const listener = vi.fn();
  observation.subscribe(listener);
  const release = holdParses();
  const first = await stream(0);
  give(first, [inputStart(1)]);
  await vi.waitFor(() => expect(parses.texts).toEqual([""]));
  give(first, [
    inputDelta(2, '{"na'),
    inputDelta(3, 'me":'),
    inputDelta(4, '"Qu'),
    inputDelta(5, 'eue"}'),
  ]);
  await idle();
  listener.mockClear();
  release();

  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toEqual([
      expect.objectContaining({ input: { name: "Queue" } }),
    ]),
  );
  await idle();
  expect(parses.texts).toEqual(["", '{"name":"Queue"}']);
  expect(listener).toHaveBeenCalledOnce();
  observation.close();
});

test("a call the record takes in or settles while its parse runs is not shown again when the parse ends", async () => {
  for (const recorded of [
    {
      ...running(),
      messages: [
        ...running().messages,
        reply("reply-1", [
          {
            type: "dynamic-tool",
            toolCallId: "call-1",
            toolName: "addPlace",
            state: "input-available",
            input: { name: "Queue" },
          },
        ]),
      ],
    },
    running(["submission-1"]),
  ]) {
    parses.texts = [];
    // eslint-disable-next-line no-await-in-loop
    const { observation, show, stream, give } = await attached();
    const shown: unknown[] = [];
    observation.subscribe(() =>
      shown.push(observation.getSnapshot().liveToolInputs),
    );
    const release = holdParses();
    // eslint-disable-next-line no-await-in-loop
    give(await stream(0), [inputStart(1), inputDelta(2, '{"name":"Queue"}')]);
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() => expect(parses.texts.length).toBeGreaterThan(0));
    show(recorded);
    expect(observation.getSnapshot().liveToolInputs).toEqual([]);
    shown.length = 0;
    release();
    // eslint-disable-next-line no-await-in-loop
    await idle();
    expect(shown).toEqual([]);
    expect(observation.getSnapshot().liveToolInputs).toEqual([]);
    observation.close();
  }
});

test("a call's parse is forgotten once a reopened stream drops the call, so its replay is parsed afresh", async () => {
  const { observation, inputText, stream, give, reopened } = await attached();
  const first = await stream(0);
  give(first, [inputStart(1), inputDelta(2, '{"name":"Queue"}')]);
  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toEqual([
      expect.objectContaining({ input: { name: "Queue" } }),
    ]),
  );
  const parsedBefore = parses.texts.filter(
    (text) => text === '{"name":"Queue"}',
  ).length;

  // The server no longer keeps the call's start: the call is dropped.
  const second = await reopened(first);
  give(second, [inputDelta(4, "}")]);
  await vi.waitFor(() => expect(inputText()).toEqual([]));

  // Its server numbered again and replays it in full, in one chunk.
  (await reopened(second)).sendTogether([
    inputStart(0),
    inputDelta(1, '{"name":"Queue"}'),
  ]);
  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toEqual([
      expect.objectContaining({ input: { name: "Queue" } }),
    ]),
  );
  expect(
    parses.texts.filter((text) => text === '{"name":"Queue"}').length,
  ).toBe(parsedBefore + 1);
  observation.close();
});

test("a call started again on a new connection never shows a parse of its earlier text, finished or late", async () => {
  const { observation, show, stream, give, reopened } = await attached();
  const shown: { readonly inputText: string; readonly input: unknown }[][] = [];
  observation.subscribe(() =>
    shown.push(
      observation
        .getSnapshot()
        .liveToolInputs.map(({ inputText, input }) => ({ inputText, input })),
    ),
  );
  const first = await stream(0);
  give(first, [inputStart(1), inputDelta(2, '{"name":"OLD"}')]);
  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toEqual([
      expect.objectContaining({ input: { name: "OLD" } }),
    ]),
  );

  // The same call starts again at once on a new connection, and the record
  // changes before the new buffer's first parse ends.
  let release = holdParses();
  const second = await reopened(first);
  const parsedBefore = parses.texts.length;
  give(second, [inputStart(0)]);
  await vi.waitFor(() => expect(parses.texts.length).toBe(parsedBefore + 1));
  show(running());
  release();
  await idle();

  // Its text grows while a parse of an earlier buffer's text is late: that
  // parse ends after yet another start, which it must not take.
  release = holdParses();
  give(second, [inputDelta(1, '{"name":"NE')]);
  await vi.waitFor(() => expect(parses.texts.at(-1)).toBe('{"name":"NE'));
  const third = await reopened(second);
  give(third, [inputStart(0)]);
  await idle();
  // The late parse ends while the new buffer's own parse is held, and the record changes.
  const releaseLate = release;
  release = holdParses();
  releaseLate();
  await idle();
  show(running());
  release();
  await idle();
  give(third, [inputDelta(1, '{"name":"NEW"}')]);
  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toEqual([
      expect.objectContaining({ input: { name: "NEW" } }),
    ]),
  );

  // Every snapshot shows input only as parsed from a prefix of its own text.
  const matching: Record<string, unknown> = {
    "": undefined,
    '{"name":"OLD"}': { name: "OLD" },
    '{"name":"NE': { name: "NE" },
    '{"name":"NEW"}': { name: "NEW" },
  };
  for (const inputs of shown) {
    for (const { inputText, input } of inputs) {
      if (input === undefined) continue;
      expect(
        Object.entries(matching).some(
          ([text, value]) =>
            inputText.startsWith(text) &&
            JSON.stringify(value) === JSON.stringify(input),
        ),
        `${inputText} shown with ${JSON.stringify(input)}`,
      ).toBe(true);
    }
  }
  expect(shown).toContainEqual([{ inputText: "", input: undefined }]);
  observation.close();
});

test("two calls of one turn, the second started again on a new connection while the first's parse runs, never show a parse of the second's earlier text", async () => {
  const { parsePartialJson } = await vi.importActual<typeof import("ai")>("ai");
  const { observation, show, stream, give, reopened } = await attached();
  const shown: { readonly inputText: string; readonly input: unknown }[][] = [];
  observation.subscribe(() =>
    shown.push(
      observation
        .getSnapshot()
        .liveToolInputs.map(({ inputText, input }) => ({ inputText, input })),
    ),
  );
  const first = await stream(0);
  give(first, [inputStart(1), inputStart(2, "call-2")]);
  await vi.waitFor(() =>
    expect(observation.getSnapshot().liveToolInputs).toHaveLength(2),
  );
  await idle();

  // The first call's parse runs while both calls' text grows.
  let release = holdParses();
  give(first, [inputDelta(3, '{"a":')]);
  await vi.waitFor(() => expect(parses.texts.at(-1)).toBe('{"a":'));
  give(first, [inputDelta(4, "1}"), inputDelta(5, "{}", "call-2")]);
  await idle();
  // The next pass reads both, and holds on the first call's parse.
  const releaseEarlier = release;
  release = holdParses();
  releaseEarlier();
  await vi.waitFor(() => expect(parses.texts.at(-1)).toBe('{"a":1}'));

  // A new connection replays through the second call's start, then the
  // parses end and the record changes while the next one waits.
  give(await reopened(first), [
    inputStart(0),
    inputDelta(1, '{"a":1}'),
    inputStart(2, "call-2"),
  ]);
  await idle();
  // The parse held ends, then the next, each while the one after it waits,
  // and the record changes while the last waits.
  for (let step = 0; step < 2; step += 1) {
    const releaseOld = release;
    release = holdParses();
    releaseOld();
    // eslint-disable-next-line no-await-in-loop
    await idle();
  }
  show(running());
  release();
  await idle();
  show(running());

  await vi.waitFor(() =>
    expect(
      observation
        .getSnapshot()
        .liveToolInputs.map(({ inputText, input }) => ({ inputText, input })),
    ).toEqual([
      { inputText: '{"a":1}', input: { a: 1 } },
      { inputText: "", input: undefined },
    ]),
  );
  // Every publication shows input only as parsed from a prefix of its own text.
  for (const inputs of shown) {
    for (const { inputText, input } of inputs) {
      if (input === undefined) continue;
      const prefixes = await Promise.all(
        Array.from({ length: inputText.length + 1 }, (_, length) =>
          parsePartialJson(inputText.slice(0, length)),
        ),
      );
      expect(
        prefixes.some(
          ({ value }) => JSON.stringify(value) === JSON.stringify(input),
        ),
        `"${inputText}" shown with ${JSON.stringify(input)}`,
      ).toBe(true);
    }
  }
  // No parse started for the second call's earlier text, which it left
  // before the pass reached it.
  expect(parses.texts).not.toContain("{}");
  observation.close();
});
