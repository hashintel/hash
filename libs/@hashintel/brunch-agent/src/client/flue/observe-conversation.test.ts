import { expect, test, vi } from "vitest";

import { liveToolRetainedEvents } from "@local/flue-aisdk-transport";

import { observeConversation } from "./observe-conversation";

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

const observe = () => {
  const { client, show } = fakeClient();
  const channel = fakeLiveChannel();
  const onError = vi.fn();
  const observation = observeConversation({
    client,
    liveToolStream: { fetch: channel.fetch, headers: {}, onError },
    tools: { clientToolNames: new Set() },
  });
  const inputText = () =>
    observation.getSnapshot().liveToolInputs.map((input) => input.inputText);
  return { observation, show, channel, onError, inputText };
};

test("a live stream cut after a new event is reopened at once, and its replay adds nothing twice", async () => {
  const { observation, show, channel, onError, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(1));
  first.send(inputDelta(2, '{"name":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  expect(onError).toHaveBeenCalledOnce();
  const second = requestAt(channel, 1);
  expect(second.submissionId).toBe("submission-1");
  // The server replays what it kept, then goes on.
  second.send(inputStart(1));
  second.send(inputDelta(2, '{"name":'));
  second.send(inputDelta(3, '"Queue"}'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));
  observation.close();
});

test("a live stream that ends with nothing new waits for the next change to the observation to reopen", async () => {
  const { observation, show, channel, onError } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  requestAt(channel, 0).end();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(channel.requests).toHaveLength(1);

  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  expect(onError).not.toHaveBeenCalled();
  observation.close();
});

test("a live stream that says its submission finished is not reopened while the record catches up", async () => {
  const { observation, show, channel } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const stream = requestAt(channel, 0);
  stream.send(inputStart(1));
  stream.send(submissionFinished(2));
  stream.end();
  await new Promise((resolve) => setTimeout(resolve, 10));
  show(running());
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(channel.requests).toHaveLength(1);
  observation.close();
});

test("a live stream is closed and forgotten once its submission settles, and closing the observation closes every stream", async () => {
  const { observation, show, channel } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const settledStream = requestAt(channel, 0);
  show(running(["submission-1"]));
  expect(settledStream.signal.aborted).toBe(true);
  show(running(["submission-1"]));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(channel.requests).toHaveLength(1);

  // A second submission's stream, open when the observation closes.
  show({
    ...running(["submission-1"]),
    messages: [
      ...running().messages,
      {
        id: "user-2",
        role: "user",
        purpose: "user",
        display: "visible",
        submissionId: "submission-2",
        parts: [{ type: "text", text: "Again.", state: "done" }],
      },
    ],
  });
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  const open = requestAt(channel, 1);
  expect(open.submissionId).toBe("submission-2");
  observation.close();
  expect(open.signal.aborted).toBe(true);
});

const idle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("a reopened stream whose replay starts after the old prefix hides the call's input instead of joining the two", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(1));
  first.send(inputDelta(2, '{"name":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  // The server no longer keeps the call's start, nor the delta at 3.
  requestAt(channel, 1).send(inputDelta(4, "}"));
  await vi.waitFor(() => expect(inputText()).toEqual([]));
  await idle();
  expect(inputText()).toEqual([]);
  observation.close();
});

test("a first attach whose replay starts mid-call shows no input for that call", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const stream = requestAt(channel, 0);
  stream.send(inputDelta(30, '"Queue"}'));
  // An event the observation shows, so the orphan delta has had its turn.
  stream.send(inputStart(31, "call-2"));
  await vi.waitFor(() => expect(inputText()).toEqual([""]));
  observation.close();
});

test("a reopened stream whose server counter started again still replays a call in full", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(10));
  first.send(inputDelta(11, '{"name":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  const second = requestAt(channel, 1);
  second.send(inputStart(0));
  second.send(inputDelta(1, '{"name":'));
  second.send(inputDelta(2, '"Queue"}'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));
  observation.close();
});

test("a reopened stream that only replays what the observation took is not reopened again at once", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(1));
  first.send(inputDelta(2, '{"name":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  const second = requestAt(channel, 1);
  second.send(inputStart(1));
  second.send(inputDelta(2, '{"name":'));
  await idle();
  expect(inputText()).toEqual(['{"name":']);
  second.cut();
  await idle();
  expect(channel.requests).toHaveLength(2);
  observation.close();
});

test("a stream that gives new events after the server's counter started again is reopened at once, and its identical replay is not", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(20));
  first.send(inputDelta(21, '{"name":'));
  first.send(inputDelta(22, '"Queue"}'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":"Queue"}']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  // The server forgot the conversation and numbers from zero: a new call.
  const second = requestAt(channel, 1);
  second.send(inputStart(0, "call-2"));
  second.send(inputDelta(1, '{"name":', "call-2"));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  second.cut();
  // No change to the record: the new events alone reopen the stream.
  await vi.waitFor(() => expect(channel.requests).toHaveLength(3));
  const third = requestAt(channel, 2);
  third.send(inputStart(0, "call-2"));
  third.send(inputDelta(1, '{"name":', "call-2"));
  await idle();
  expect(inputText()).toEqual(['{"name":']);
  third.cut();
  await idle();
  expect(channel.requests).toHaveLength(3);
  observation.close();
});

test("a reopened stream whose replay is cut short or empty gives nothing new, whatever its sequences", async () => {
  const { observation, show, channel } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(5));
  first.send(inputDelta(6, '{"name":'));
  first.send(inputDelta(7, '"Queue"}'));
  await idle();
  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));

  // A replay of the earlier part of what the observation took, cut short.
  const second = requestAt(channel, 1);
  second.send(inputStart(5));
  second.send(inputDelta(6, '{"name":'));
  await idle();
  second.cut();
  await idle();
  expect(channel.requests).toHaveLength(2);

  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(3));
  requestAt(channel, 2).end();
  await idle();
  expect(channel.requests).toHaveLength(3);
  observation.close();
});

test("what one submission's stream gave does not make another's events old", async () => {
  const { observation, show, channel } = observe();
  const twoRunning: FlueConversationState = {
    ...running(),
    messages: [
      ...running().messages,
      {
        id: "user-2",
        role: "user",
        purpose: "user",
        display: "visible",
        submissionId: "submission-2",
        parts: [{ type: "text", text: "Again.", state: "done" }],
      },
    ],
  };
  show(twoRunning);
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  const firstSubmission = requestAt(channel, 0);
  firstSubmission.send({ ...correlation(3), kind: "turn-finished" });
  await idle();

  const secondSubmission = requestAt(channel, 1);
  expect(secondSubmission.submissionId).toBe("submission-2");
  secondSubmission.send({
    ...correlation(3),
    submissionId: "submission-2",
    kind: "turn-finished",
  });
  await idle();
  secondSubmission.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(3));
  expect(requestAt(channel, 2).submissionId).toBe("submission-2");
  observation.close();
});

test("a stream that gives a call's events again at the same sequences but with other content is reopened at once, and its replay is not", async () => {
  const { observation, show, channel, inputText } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  const first = requestAt(channel, 0);
  first.send(inputStart(0));
  first.send(inputDelta(1, '{"name":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"name":']));

  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));
  // The server forgot the conversation; the same call and sequences, other input.
  const second = requestAt(channel, 1);
  second.send(inputStart(0));
  second.send(inputDelta(1, '{"label":'));
  await vi.waitFor(() => expect(inputText()).toEqual(['{"label":']));

  second.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(3));
  const third = requestAt(channel, 2);
  third.send(inputStart(0));
  third.send(inputDelta(1, '{"label":'));
  await idle();
  third.cut();
  await idle();
  expect(channel.requests).toHaveLength(3);

  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(4));
  // A replay cut short after its first event.
  const fourth = requestAt(channel, 3);
  fourth.send(inputStart(0));
  await idle();
  fourth.cut();
  await idle();
  expect(channel.requests).toHaveLength(4);
  expect(inputText()).toEqual([""]);
  observation.close();
});

test("an event a replay gives again counts as given last, so a full window's replay after the server numbered again is not new", async () => {
  const { observation, show, channel } = observe();
  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(1));
  // A whole window: the call's start, then deltas to the window's end.
  const first = requestAt(channel, 0);
  first.send(inputStart(0));
  for (let sequence = 1; sequence < liveToolRetainedEvents; sequence++) {
    first.send(inputDelta(sequence, "a"));
  }
  await idle();
  first.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(2));

  // The server forgot the conversation: the same start, then another delta.
  const second = requestAt(channel, 1);
  second.send(inputStart(0));
  second.send(inputDelta(1, "b"));
  await idle();
  second.cut();
  await vi.waitFor(() => expect(channel.requests).toHaveLength(3));

  const third = requestAt(channel, 2);
  third.send(inputStart(0));
  third.send(inputDelta(1, "b"));
  await idle();
  third.cut();
  await idle();
  expect(channel.requests).toHaveLength(3);

  show(running());
  await vi.waitFor(() => expect(channel.requests).toHaveLength(4));
  // A replay cut short after its first event.
  const fourth = requestAt(channel, 3);
  fourth.send(inputStart(0));
  await idle();
  fourth.cut();
  await idle();
  expect(channel.requests).toHaveLength(4);
  observation.close();
});
