import { expect, test, vi } from "vitest";

import { liveToolRetainedEvents } from "@local/flue-aisdk-transport";

import { observeFlue } from "./observe";

import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";
import type { LiveToolEvent } from "@local/flue-aisdk-transport";

type Observation = ReturnType<FlueClient["observe"]>;

const conversationUrl = "http://brunch.test/agents/petrinaut/instance";

/** A Flue client whose observation shows what the test sets. */
const fakeClient = () => {
  let snapshot: AgentConversationObservationSnapshot = {
    conversation: undefined,
    offset: undefined,
    phase: "loading",
    error: undefined,
  };
  const listeners = new Set<() => void>();
  const observation = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () => {},
    close: () => {},
  } as unknown as Observation;
  const client = {
    url: conversationUrl,
    observe: () => observation,
  } as unknown as FlueClient;
  const show = (conversation: FlueConversationState) => {
    snapshot = { ...snapshot, phase: "live", conversation };
    for (const listener of listeners) listener();
  };
  return { client, show };
};

/** One request to the live channel, whose response body the test writes, ends or cuts. */
type LiveRequest = {
  readonly submissionId: string | null;
  readonly signal: AbortSignal;
  readonly send: (event: LiveToolEvent) => void;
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
): LiveToolEvent => ({
  ...correlation(sequence),
  kind: "tool-input-start",
  toolCallId,
  toolName: "addPlace",
});

const inputDelta = (
  sequence: number,
  inputTextDelta: string,
  toolCallId = "call-1",
): LiveToolEvent => ({
  ...correlation(sequence),
  kind: "tool-input-delta",
  toolCallId,
  toolName: "addPlace",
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
  const { client, show } = fakeClient();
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
