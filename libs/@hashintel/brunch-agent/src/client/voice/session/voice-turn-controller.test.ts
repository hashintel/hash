import { describe, expect, test, vi } from "vitest";

import { VoiceError } from "../../../contracts/voice/voice-diagnostics";
import { VoiceTurnController } from "./voice-turn-controller";

import type { CanonicalSpeechSegment } from "../live/canonical-speech";
import type { OpenAIRealtimeSessionEvent } from "../realtime/openai-realtime-session";
import type { RealtimeBrunchBridgeEvent } from "../realtime/realtime-brunch-bridge";
import type { VoiceLatencyEvent } from "./voice-turn-controller";

type TestBridgeEvent =
  | Exclude<
      RealtimeBrunchBridgeEvent,
      { type: "submission-started" | "transcript-rejected" }
    >
  | (Omit<
      Extract<RealtimeBrunchBridgeEvent, { type: "submission-started" }>,
      "itemId"
    > & { readonly itemId?: string })
  | (Omit<
      Extract<RealtimeBrunchBridgeEvent, { type: "transcript-rejected" }>,
      "itemId"
    > & { readonly itemId?: string });

const createHarness = () => {
  let epoch = 0;
  let latestInputItemId: string | null = null;
  let now = 0;
  let sessionListener:
    | ((event: OpenAIRealtimeSessionEvent) => void)
    | undefined;
  let bridgeListener: ((event: RealtimeBrunchBridgeEvent) => void) | undefined;
  const session = {
    cancelOutput: vi.fn<() => Promise<void>>(async () => undefined),
    connect: vi.fn(async () => ++epoch),
    disconnect: vi.fn(async () => undefined),
    setInterruptionBySpeaking: vi.fn(),
    setMicrophoneEnabled: vi.fn(),
    setSpeakerMuted: vi.fn(),
    setSpeakerVolume: vi.fn(),
    speakCanonical: vi.fn(),
    subscribe: vi.fn(
      (listener: (event: OpenAIRealtimeSessionEvent) => void) => {
        sessionListener = listener;
        return () => {
          sessionListener = undefined;
        };
      },
    ),
  };
  const bridge = {
    cancelPendingSpeech: vi.fn(),
    completeTurnHandoff: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    subscribe: vi.fn((listener: (event: RealtimeBrunchBridgeEvent) => void) => {
      bridgeListener = listener;
      return () => {
        bridgeListener = undefined;
      };
    }),
    updateChat: vi.fn(),
  };
  const submitText = vi.fn(async () => ({ kind: "message" as const }));
  const latencyEvents: VoiceLatencyEvent[] = [];
  const controller = new VoiceTurnController({
    bridge,
    now: () => now,
    onLatencyEvent: (event) => latencyEvents.push(event),
    session,
    submitText,
  });

  return {
    advanceTime: (elapsedMs: number) => {
      now += elapsedMs;
    },
    bridge,
    controller,
    emitBridge: (event: TestBridgeEvent) => {
      if (
        event.type === "submission-started" ||
        event.type === "transcript-rejected"
      ) {
        bridgeListener?.({
          ...event,
          itemId: event.itemId ?? latestInputItemId ?? "test-input",
        });
      } else {
        bridgeListener?.(event);
      }
    },
    emitSession: (event: OpenAIRealtimeSessionEvent) => {
      if (event.type === "input-speech-started") {
        latestInputItemId = event.itemId;
      }
      sessionListener?.(event);
    },
    latencyEvents,
    session,
    submitText,
  };
};

const question = (
  id: string,
  text = "What happens after approval?",
): CanonicalSpeechSegment => ({
  contentHash: "fnv1a32:12345678",
  id,
  messageId: `message-${id}`,
  partId: id,
  source: "assistant-text",
  text,
});

const markedQuestion = (
  id: string,
  text = "What happens after approval?",
): CanonicalSpeechSegment => ({
  ...question(id, text),
  source: "assistant-question",
});

describe("VoiceTurnController", () => {
  test("keeps interruption preference through end and reconnect and disables manual handover", async () => {
    const harness = createHarness();
    harness.controller.setInterruptionBySpeaking(true);
    await harness.controller.start();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [],
      questionSegment: markedQuestion("question"),
      status: "ready",
    });
    harness.emitSession({
      type: "output-started",
      connectionEpoch: 1,
      responseId: "response",
      speechRequestId: "speech",
    });
    await harness.controller.takeTurn();
    expect(harness.session.cancelOutput).not.toHaveBeenCalled();
    await harness.controller.reconnect();
    expect(harness.controller.getSnapshot().interruptionBySpeaking).toBe(true);
    await harness.controller.end();
    await harness.controller.start();
    expect(harness.controller.getSnapshot().interruptionBySpeaking).toBe(true);
    harness.controller.setInterruptionBySpeaking(false);
    expect(harness.session.setInterruptionBySpeaking).toHaveBeenLastCalledWith(
      false,
    );
  });

  test("records the content-free Voice lifecycle once in causal order", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitBridge({
      answer: "Private finalized answer",
      deliveryId: "call-opaque",
      type: "submission-started",
    });
    harness.advanceTime(10);
    harness.emitBridge({
      deliveryId: "call-opaque",
      submissionId: "submission-opaque",
      type: "submission-admitted",
    });
    harness.emitBridge({
      deliveryId: "call-opaque",
      submissionId: "submission-opaque",
      type: "submission-admitted",
    });
    harness.advanceTime(10);
    harness.emitBridge({
      answer: "Private finalized answer",
      deliveryId: "call-opaque",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "call-opaque",
      type: "canonical-text-ready",
    });
    harness.advanceTime(10);
    harness.emitBridge({
      deliveryId: "call-opaque",
      type: "submission-settled",
    });
    harness.advanceTime(10);
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-opaque",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-duplicate",
      type: "canonical-speech-requested",
    });
    harness.advanceTime(10);
    const outputStarted: OpenAIRealtimeSessionEvent = {
      connectionEpoch: 1,
      responseId: "response-opaque",
      speechRequestId: "speech-opaque",
      type: "output-started",
    };
    harness.emitSession(outputStarted);
    harness.emitSession(outputStarted);

    expect(harness.latencyEvents).toEqual([
      {
        correlationId: "call-opaque",
        elapsedMs: 10,
        name: "submission-admitted",
      },
      {
        correlationId: "call-opaque",
        elapsedMs: 20,
        name: "first-canonical-text",
      },
      {
        correlationId: "call-opaque",
        elapsedMs: 30,
        name: "submission-settled",
      },
      {
        correlationId: "call-opaque",
        elapsedMs: 40,
        name: "first-tts-request",
      },
      {
        correlationId: "call-opaque",
        elapsedMs: 50,
        name: "first-tts-audio",
      },
    ]);
    expect(JSON.stringify(harness.latencyEvents)).not.toContain(
      "Private finalized answer",
    );

    await harness.controller.end();
    harness.emitBridge({
      deliveryId: "call-opaque",
      type: "submission-settled",
    });
    harness.emitSession(outputStarted);
    expect(harness.latencyEvents).toHaveLength(5);
  });

  test("opens a continuous microphone before starting canonical question speech", async () => {
    const harness = createHarness();
    const order: string[] = [];
    harness.session.setMicrophoneEnabled.mockImplementation((enabled) => {
      if (enabled) order.push("microphone-on");
    });
    harness.bridge.start.mockImplementation(() => order.push("bridge-start"));
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-1")],
      questionSegment: markedQuestion("ask-1"),
      status: "ready",
    });

    await harness.controller.start();

    expect(order).toEqual(["microphone-on", "bridge-start"]);
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connected",
      currentQuestion: "What happens after approval?",
      input: "listening",
      microphoneEnabled: true,
      output: "idle",
    });
  });

  test("records question visibility only when finalized-turn identity changes", async () => {
    const harness = createHarness();
    const initial = markedQuestion("finalized-turn-1", "First response?");
    const next = markedQuestion(
      "finalized-turn-2",
      "Explanation.\n\nNext question?",
    );
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [initial],
      questionSegment: initial,
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      answer: "An answer.",
      deliveryId: "delivery-1",
      type: "submission-started",
    });
    harness.advanceTime(25);

    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [initial, next],
      questionSegment: next,
      status: "ready",
    });
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [initial, next],
      questionSegment: next,
      status: "ready",
    });

    expect(harness.latencyEvents).toContainEqual({
      correlationId: next.id,
      elapsedMs: 25,
      name: "question-visible",
    });
    expect(
      harness.latencyEvents.filter(({ name }) => name === "question-visible"),
    ).toHaveLength(1);
    expect(harness.controller.getSnapshot().currentQuestion).toBe(next.text);
  });

  test("tracks assistant playback without admitting automatic barge-in", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-1",
      speechRequestId: "speech-1",
      type: "output-started",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "speaking",
    });

    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-user",
      type: "input-speech-started",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      microphoneEnabled: true,
      output: "speaking",
    });
    expect(harness.session.cancelOutput).not.toHaveBeenCalled();
  });

  test("clears pre-output capture and only commits fresh post-handoff input", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-late-transcript")],
      questionSegment: markedQuestion("ask-late-transcript"),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-before-output",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-before-output",
      },
      text: "Pre-output partial",
      type: "partial",
    });
    expect(harness.controller.getSnapshot().partialText).toBe(
      "Pre-output partial",
    );

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-output",
      speechRequestId: "speech-output",
      type: "output-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-before-output",
      },
      text: "This completed too late.",
      type: "completed",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      lastCommittedText: "",
      partialText: "",
    });

    await harness.controller.takeTurn();
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-after-handoff",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-after-handoff",
      },
      text: "Fresh post-handoff answer.",
      type: "completed",
    });
    harness.emitBridge({
      answer: "Fresh post-handoff answer.",
      deliveryId: "fresh-delivery",
      type: "submission-started",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "submitting",
      lastCommittedText: "Fresh post-handoff answer.",
      partialText: "",
    });
  });

  test("clears capture when canonical speech is requested before output starts", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-request")],
      questionSegment: markedQuestion("ask-request"),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      deliveryId: "voice-request",
      segments: [question("ask-request")],
      type: "canonical-response-ready",
    });
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-before-request",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-before-request",
      },
      text: "Provisional pre-request words",
      type: "partial",
    });

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-request",
      type: "canonical-speech-requested",
    });

    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: true,
      lastCommittedText: "",
      partialText: "",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-before-request",
      },
      text: "This completed before output started.",
      type: "completed",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      lastCommittedText: "",
      partialText: "",
    });
    expect(harness.submitText).not.toHaveBeenCalled();

    await harness.controller.takeTurn();
    expect(harness.bridge.completeTurnHandoff).toHaveBeenCalledOnce();
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-after-handoff",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "item-after-handoff",
      },
      text: "Fresh post-handoff answer.",
      type: "completed",
    });
    harness.emitBridge({
      answer: "Fresh post-handoff answer.",
      deliveryId: "fresh-delivery",
      type: "submission-started",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "submitting",
      lastCommittedText: "Fresh post-handoff answer.",
      partialText: "",
    });
  });

  test("preserves in-flight interruption text through queued canonical speech", async () => {
    const harness = createHarness();
    harness.controller.setInterruptionBySpeaking(true);
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      interruptionBySpeaking: true,
      itemId: "interruption",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "interruption" },
      text: "The supervisor",
      type: "partial",
    });

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-follow-on",
      type: "canonical-speech-requested",
    });
    expect(harness.controller.getSnapshot().partialText).toBe("The supervisor");

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-follow-on",
      speechRequestId: "speech-follow-on",
      type: "output-started",
    });
    expect(harness.controller.getSnapshot().partialText).toBe("The supervisor");
  });

  test("offers handoff for canonical output without a question marker", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-without-question",
      type: "canonical-speech-requested",
    });

    expect(harness.controller.getSnapshot().canTakeTurn).toBe(true);
    await harness.controller.takeTurn();
    expect(harness.bridge.completeTurnHandoff).toHaveBeenCalledOnce();
  });

  test("offers handoff when canonical output follows an answered question", async () => {
    const harness = createHarness();
    const answeredQuestion = markedQuestion("ask-answered");
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [answeredQuestion],
      questionSegment: answeredQuestion,
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-answered",
      type: "submission-started",
    });
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-answered",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "call-answered",
      type: "submission-settled",
    });
    harness.emitBridge({
      deliveryId: "call-answered",
      segments: [question("follow-on", "Here is the follow-on detail.")],
      type: "canonical-response-ready",
    });

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-after-answer",
      type: "canonical-speech-requested",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: true,
      input: "listening",
      output: "waiting-for-tool",
    });
  });

  test("keeps handoff unavailable while disconnected or paused", async () => {
    const harness = createHarness();
    expect(harness.controller.getSnapshot().canTakeTurn).toBe(false);
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-before-pause",
      type: "canonical-speech-requested",
    });

    harness.controller.pause();

    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: false,
      input: "paused",
    });
  });

  test("hands off an active response once and applies the latest mute preference after cancellation", async () => {
    const harness = createHarness();
    let finishCancellation: (() => void) | undefined;
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-handoff")],
      questionSegment: markedQuestion("ask-handoff"),
      status: "ready",
    });
    await harness.controller.start();
    harness.session.cancelOutput.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }),
    );
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-handoff",
      speechRequestId: "speech-handoff",
      type: "output-started",
    });
    harness.session.cancelOutput.mockClear();

    expect(harness.controller.getSnapshot().canTakeTurn).toBe(true);
    const handoff = harness.controller.takeTurn();
    const repeatedHandoff = harness.controller.takeTurn();

    expect(repeatedHandoff).toBe(handoff);
    expect(harness.bridge.cancelPendingSpeech).toHaveBeenCalledOnce();
    expect(harness.bridge.cancelPendingSpeech).toHaveBeenCalledWith({
      discardPendingInterruption: true,
    });
    expect(harness.session.cancelOutput).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: false,
      output: "cancelling",
    });

    harness.session.setMicrophoneEnabled.mockClear();
    harness.controller.setMicrophoneMuted(true);
    harness.controller.setMicrophoneMuted(false);
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot().microphoneEnabled).toBe(true);

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-handoff",
      type: "output-interrupted",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-handoff",
      playbackExpected: false,
      status: "cancelled",
      type: "response-terminal",
    });
    expect(harness.controller.getSnapshot().output).toBe("cancelling");

    finishCancellation?.();
    await handoff;

    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledWith(true);
    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: false,
      microphoneEnabled: true,
      output: "interrupted",
    });
  });

  test("reopens the microphone only after cancellation and Brunch settlement", async () => {
    const harness = createHarness();
    let finishCancellation: (() => void) | undefined;
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("answered-question")],
      questionSegment: markedQuestion("answered-question"),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      answer: "The approved answer.",
      deliveryId: "voice-request",
      type: "submission-started",
    });
    harness.emitBridge({
      answer: "The approved answer.",
      deliveryId: "voice-request",
      type: "submission-accepted",
    });
    harness.controller.updateChat({
      canAcceptInterviewAnswer: false,
      canonicalSegments: [question("next-question")],
      questionSegment: markedQuestion("next-question"),
      status: "streaming",
    });
    harness.session.cancelOutput.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }),
    );
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-handoff",
      speechRequestId: "speech-handoff",
      type: "output-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    const handoff = harness.controller.takeTurn();
    let handoffFinished = false;
    void handoff.then(() => {
      handoffFinished = true;
    });
    await Promise.resolve();

    expect(handoffFinished).toBe(false);
    expect(harness.bridge.completeTurnHandoff).not.toHaveBeenCalled();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledWith(false);

    finishCancellation?.();
    await Promise.resolve();
    expect(handoffFinished).toBe(false);
    expect(harness.bridge.completeTurnHandoff).not.toHaveBeenCalled();

    harness.emitBridge({
      deliveryId: "voice-request",
      type: "submission-settled",
    });
    harness.emitBridge({
      deliveryId: "voice-request",
      segments: [],
      type: "canonical-response-ready",
    });
    expect(handoffFinished).toBe(false);
    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
      input: "listening",
      microphoneEnabled: true,
      output: "idle",
    });
    await handoff;

    expect(harness.bridge.completeTurnHandoff).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("cancels queued and later speech when the host stops a response", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.controller.cancelPendingSpeech();

    expect(harness.bridge.cancelPendingSpeech).toHaveBeenCalledOnce();
    expect(harness.session.cancelOutput).toHaveBeenCalledOnce();
  });

  test("releases bridge ownership after pending output cancellation is acknowledged", async () => {
    const harness = createHarness();
    let finishCancellation: (() => void) | undefined;
    harness.session.cancelOutput.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }),
    );
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-pending-cancellation",
      type: "canonical-speech-requested",
    });

    harness.controller.cancelPendingSpeech();
    expect(harness.bridge.completeTurnHandoff).not.toHaveBeenCalled();

    finishCancellation?.();
    await vi.waitFor(() =>
      expect(harness.bridge.completeTurnHandoff).toHaveBeenCalledOnce(),
    );
  });

  test("keeps the user turn when cancelled pending speech settles later", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-handoff")],
      questionSegment: markedQuestion("ask-handoff"),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-handoff",
      speechRequestId: "speech-handoff",
      type: "output-started",
    });

    await harness.controller.takeTurn();
    harness.session.setMicrophoneEnabled.mockClear();
    harness.emitBridge({
      deliveryId: "voice-1",
      segments: [question("ask-late", "Retained late response")],
      speechCancelled: true,
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "interrupted",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("restores capture when generated speech is interrupted before playback", async () => {
    const harness = createHarness();
    harness.controller.setInterruptionBySpeaking(true);
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-generated",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-generated",
      speechRequestId: "speech-generated",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      interruptionBySpeaking: true,
      itemId: "interrupting-answer",
      type: "input-speech-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-generated",
      speechRequestId: "speech-generated",
      type: "output-interrupted",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "interrupted",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledWith(true);
  });

  test("restores capture when cancelled settlement arrives after interrupted early speech", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-interrupted-early",
      type: "submission-started",
    });
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-interrupted-early",
      type: "submission-accepted",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-interrupted-early",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-interrupted-early",
      speechRequestId: "speech-interrupted-early",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-interrupted-early",
      type: "output-interrupted",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-interrupted-early",
      playbackExpected: false,
      status: "cancelled",
      type: "response-terminal",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitBridge({
      deliveryId: "call-interrupted-early",
      segments: [],
      speechCancelled: true,
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "interrupted",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("replays exact canonical response segments but does not infer a question from the final segment", async () => {
    const harness = createHarness();
    const context = question("context", "Approval is required before release.");
    const nextQuestion = question("ask-replay", "Who approves release?");
    await harness.controller.start();

    harness.emitBridge({
      deliveryId: "voice-1",
      segments: [context, nextQuestion],
      type: "canonical-response-ready",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      speechRequestId: "speech-source",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
    });
    harness.controller.readFullResponse();
    expect(harness.session.speakCanonical).not.toHaveBeenCalled();

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: false,
      responseId: "unrelated-response",
      status: "completed",
      type: "response-terminal",
    });
    expect(harness.controller.getSnapshot().canRepeatQuestion).toBe(false);

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-source",
      status: "completed",
      type: "response-terminal",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: false,
    });

    expect(harness.session.speakCanonical).not.toHaveBeenCalled();

    harness.controller.readFullResponse();
    expect(harness.session.speakCanonical).toHaveBeenCalledOnce();
    expect(harness.session.speakCanonical).toHaveBeenCalledWith([
      context,
      nextQuestion,
    ]);
  });

  test("repeats only the exact Brunch-marked question after replay settles", async () => {
    const harness = createHarness();
    const context = question("context", "Approval is required before release.");
    const finalProse = question(
      "response-prose",
      "The approver is recorded. I can explain the escalation path.",
    );
    const exactQuestion: CanonicalSpeechSegment = {
      ...question("marked-question", "Who approves release?"),
      messageId: finalProse.messageId,
      source: "assistant-question",
    };
    await harness.controller.start();

    harness.emitBridge({
      deliveryId: "voice-1",
      questionSegment: exactQuestion,
      segments: [context, finalProse],
      type: "canonical-response-ready",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      speechRequestId: "speech-source",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      type: "output-stopped",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-source",
      status: "completed",
      type: "response-terminal",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: true,
    });

    harness.controller.repeatQuestion();

    expect(harness.session.speakCanonical).toHaveBeenCalledOnce();
    expect(harness.session.speakCanonical).toHaveBeenCalledWith([
      exactQuestion,
    ]);
  });

  test.each(["resolved", "rejected"] as const)(
    "keeps replay disabled until generic cancellation is %s",
    async (cancellationOutcome) => {
      const harness = createHarness();
      const replayQuestion = markedQuestion(
        "replay-after-cancellation",
        "Who approves release?",
      );
      let finishCancellation: (() => void) | undefined;
      harness.session.cancelOutput.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            finishCancellation = () => {
              if (cancellationOutcome === "resolved") {
                resolve();
              } else {
                reject(new Error("Cancellation failed."));
              }
            };
          }),
      );
      await harness.controller.start();
      harness.emitBridge({
        deliveryId: "voice-replay",
        questionSegment: replayQuestion,
        segments: [replayQuestion],
        type: "canonical-response-ready",
      });
      harness.emitSession({
        connectionEpoch: 1,
        responseId: "response-replay",
        speechRequestId: "speech-replay",
        type: "output-started",
      });
      harness.emitSession({
        connectionEpoch: 1,
        responseId: "response-replay",
        type: "output-stopped",
      });
      harness.emitSession({
        connectionEpoch: 1,
        responseId: "response-replay",
        playbackExpected: true,
        status: "completed",
        type: "response-terminal",
      });
      expect(harness.controller.getSnapshot()).toMatchObject({
        canReadFullResponse: true,
        canRepeatQuestion: true,
        input: "listening",
        output: "idle",
      });

      harness.controller.cancelPendingSpeech();

      expect(harness.controller.getSnapshot()).toMatchObject({
        canReadFullResponse: false,
        canRepeatQuestion: false,
      });
      harness.controller.readFullResponse();
      harness.controller.repeatQuestion();
      expect(harness.session.speakCanonical).not.toHaveBeenCalled();

      finishCancellation?.();
      await vi.waitFor(() =>
        expect(harness.controller.getSnapshot()).toMatchObject({
          canReadFullResponse: true,
          canRepeatQuestion: true,
          input: "listening",
          output: "idle",
        }),
      );
    },
  );

  test("disables replay while the user is capturing input", async () => {
    const harness = createHarness();
    const segment = question("ask-capture");
    await harness.controller.start();
    harness.emitBridge({
      deliveryId: "voice-1",
      segments: [segment],
      type: "canonical-response-ready",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      speechRequestId: "speech-source",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      type: "output-stopped",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-source",
      playbackExpected: true,
      status: "completed",
      type: "response-terminal",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: false,
    });

    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-user",
      type: "input-speech-started",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
    });
  });

  test("keeps capture closed from submission until canonical output settles", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-started",
    });
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "submitting",
      lastAnswerDelivery: "pending",
      lastCommittedText: "The supervisor approves it.",
      microphoneEnabled: true,
      output: "waiting-for-tool",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "call-1",
      segments: [question("ask-2", "Who acts next?")],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      lastAnswerDelivery: "delivered",
      microphoneEnabled: true,
      output: "waiting-for-tool",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-next",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-next",
      speechRequestId: "speech-next",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-next",
      status: "completed",
      type: "response-terminal",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-next",
      type: "output-stopped",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("returns to idle after a completed submission with no canonical response", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitBridge({
      answer: "The silent answer.",
      deliveryId: "voice-silent",
      type: "submission-started",
    });
    harness.emitBridge({
      answer: "The silent answer.",
      deliveryId: "voice-silent",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "voice-silent",
      type: "submission-settled",
    });
    harness.emitBridge({
      deliveryId: "voice-silent",
      segments: [],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
      input: "listening",
      lastAnswerDelivery: "delivered",
      microphoneEnabled: true,
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("returns to listening after a durably stopped turn without speaking", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitBridge({
      answer: "Stop this one.",
      deliveryId: "voice-1",
      type: "submission-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();
    harness.emitBridge({
      answer: "Stop this one.",
      deliveryId: "voice-1",
      type: "submission-accepted",
    });
    harness.advanceTime(40);
    harness.emitBridge({ deliveryId: "voice-1", type: "submission-settled" });
    harness.emitBridge({
      deliveryId: "voice-1",
      outcome: "aborted",
      type: "submission-stopped",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      lastAnswerDelivery: "delivered",
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledOnce();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledWith(true);
    expect(harness.latencyEvents).toContainEqual({
      correlationId: "voice-1",
      elapsedMs: 40,
      name: "submission-settled",
    });
  });

  test("keeps finished early speech idle and restores capture after canonical settlement", async () => {
    const harness = createHarness();
    const nextQuestion = markedQuestion("ask-early", "Who acts next?");
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-early",
      type: "submission-started",
    });
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-early",
      type: "submission-accepted",
    });
    harness.session.setMicrophoneEnabled.mockClear();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-early",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      speechRequestId: "speech-early",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-early",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      type: "output-stopped",
    });

    harness.emitBridge({
      deliveryId: "call-early",
      questionSegment: nextQuestion,
      segments: [nextQuestion],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: true,
      input: "listening",
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("returns to idle and restores capture when completed output has no audio", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-silent",
      type: "canonical-speech-requested",
    });

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: false,
      responseId: "response-silent",
      speechRequestId: "speech-silent",
      status: "completed",
      type: "response-terminal",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("returns to idle when canonical creation is cancelled before a response exists", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-cancelled",
      type: "canonical-speech-requested",
    });

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: false,
      speechRequestId: "speech-cancelled",
      status: "cancelled",
      type: "response-terminal",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("keeps capture closed when more canonical speech starts at settlement", async () => {
    const harness = createHarness();
    const finalSegment = markedQuestion("ask-final", "Who acts next?");
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-queued",
      type: "submission-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-early",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      speechRequestId: "speech-early",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      playbackExpected: true,
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      type: "output-stopped",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-final",
      type: "canonical-speech-requested",
    });
    harness.emitBridge({
      deliveryId: "call-queued",
      questionSegment: finalSegment,
      segments: [finalSegment],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
      input: "listening",
      output: "waiting-for-tool",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-final",
      speechRequestId: "speech-final",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-final",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-final",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: true,
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("keeps follow-on speech pending when the earlier output stop arrives late", async () => {
    const harness = createHarness();
    const followOnQuestion = markedQuestion("ask-follow-on", "Who acts next?");
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [followOnQuestion],
      questionSegment: followOnQuestion,
      status: "ready",
    });
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-early",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      speechRequestId: "speech-early",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-early",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-follow-on",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-follow-on",
      speechRequestId: "speech-follow-on",
      playbackExpected: true,
      status: "completed",
      type: "response-terminal",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-early",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
      canTakeTurn: true,
      output: "waiting-for-tool",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-follow-on",
      speechRequestId: "speech-follow-on",
      type: "output-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-follow-on",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot().output).toBe("idle");
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("keeps active playback speaking when a queued silent response settles", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-playing",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-playing",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-queued",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-playing",
      speechRequestId: "speech-playing",
      type: "output-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: false,
      responseId: "response-queued",
      speechRequestId: "speech-queued",
      status: "completed",
      type: "response-terminal",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canTakeTurn: true,
      output: "speaking",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);
  });

  test("keeps active playback owned when terminal metadata omits audio", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-playing",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-playing",
      speechRequestId: "speech-playing",
      type: "output-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: false,
      responseId: "response-playing",
      speechRequestId: "speech-playing",
      status: "completed",
      type: "response-terminal",
    });

    expect(harness.controller.getSnapshot().output).toBe("speaking");
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-playing",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot().output).toBe("idle");
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("preserves speaking output when canonical settlement arrives during playback", async () => {
    const harness = createHarness();
    const nextQuestion = markedQuestion("ask-playing", "Who acts next?");
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-playing",
      type: "submission-started",
    });
    harness.emitSession({
      connectionEpoch: 1,
      speechRequestId: "speech-playing",
      type: "canonical-speech-requested",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-playing",
      speechRequestId: "speech-playing",
      type: "output-started",
    });
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitBridge({
      deliveryId: "call-playing",
      questionSegment: nextQuestion,
      segments: [nextQuestion],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: false,
      canRepeatQuestion: false,
      input: "listening",
      output: "speaking",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    harness.emitSession({
      connectionEpoch: 1,
      playbackExpected: true,
      responseId: "response-playing",
      status: "completed",
      type: "response-terminal",
    });
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-playing",
      type: "output-stopped",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReadFullResponse: true,
      canRepeatQuestion: true,
      output: "idle",
    });
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("restores capture after a cancelled reply finishes provider cancellation", async () => {
    const harness = createHarness();
    let finishCancellation: (() => void) | undefined;
    await harness.controller.start();
    harness.emitBridge({
      answer: "Cancel this reply.",
      deliveryId: "call-cancelled",
      type: "submission-started",
    });
    harness.session.cancelOutput.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }),
    );
    harness.controller.cancelPendingSpeech();
    harness.session.setMicrophoneEnabled.mockClear();

    harness.emitBridge({
      deliveryId: "call-cancelled",
      segments: [],
      speechCancelled: true,
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      output: "interrupted",
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);

    finishCancellation?.();
    await Promise.resolve();

    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  });

  test("restores submission state when resumed before Brunch releases the turn", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-started",
    });

    harness.controller.pause();
    await harness.controller.resume();

    expect(harness.bridge.cancelPendingSpeech).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "submitting",
      lastAnswerDelivery: "pending",
      microphoneEnabled: true,
    });

    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "call-1",
      segments: [question("ask-2", "Who acts next?")],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      lastAnswerDelivery: "delivered",
    });
  });

  test("does not bind an accepted answer to a question that arrived during submission", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-1")],
      questionSegment: markedQuestion("ask-1"),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-started",
    });

    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [question("ask-2", "Who acts next?")],
      questionSegment: markedQuestion("ask-2", "Who acts next?"),
      status: "ready",
    });
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-accepted",
    });
    harness.emitBridge({
      deliveryId: "call-1",
      segments: [question("ask-2", "Who acts next?")],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      canReviseLastAnswer: false,
      currentQuestion: "Who acts next?",
      input: "listening",
      lastAnswerDelivery: "delivered",
    });
    await expect(
      harness.controller.submitCorrection("A corrected answer"),
    ).resolves.toBe(false);
    expect(harness.submitText).not.toHaveBeenCalled();
  });

  test("cancels pending output when a paused Brunch response arrives", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-started",
    });

    harness.controller.pause();
    harness.emitBridge({
      deliveryId: "call-1",
      segments: [question("ask-2", "Who acts next?")],
      type: "canonical-response-ready",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "paused",
      microphoneEnabled: false,
      output: "interrupted",
    });
    expect(harness.session.cancelOutput).toHaveBeenCalledOnce();

    await harness.controller.resume();
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
    });
  });

  test("keeps partial transcripts display-only and capture active", async () => {
    const harness = createHarness();
    await harness.controller.start();

    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-1",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
      text: "The supervisor",
      type: "partial",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
      text: " approves it",
      type: "partial",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
      partialText: "The supervisor approves it",
    });
    expect(harness.submitText).not.toHaveBeenCalled();
  });

  test.each(["empty", "failed"] as const)(
    "reports a recoverable not-heard notice for a %s transcript",
    async (reason) => {
      const harness = createHarness();
      await harness.controller.start();
      harness.emitSession({
        connectionEpoch: 1,
        itemId: "item-1",
        type: "input-speech-started",
      });
      harness.emitSession({
        key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
        text: "Provisional words",
        type: "partial",
      });

      harness.emitBridge({ reason, type: "transcript-rejected" });

      expect(harness.controller.getSnapshot()).toMatchObject({
        input: "listening",
        inputNotice: "not-heard",
        partialText: "",
      });
      expect(harness.submitText).not.toHaveBeenCalled();
    },
  );

  test.each(["prompt-regurgitation", "self-echo"] as const)(
    "preserves a retained answer after a later %s rejection",
    async (reason) => {
      const harness = createHarness();
      await harness.controller.start();
      harness.emitBridge({
        answer: "The retained answer",
        type: "transcript-retained",
      });

      harness.emitBridge({ reason, type: "transcript-rejected" });

      expect(harness.controller.getSnapshot()).toMatchObject({
        inputNotice: "answer-pending",
        partialText: "The retained answer",
      });
    },
  );

  test.each(["empty", "failed"] as const)(
    "preserves a retained answer through a later %s transcript",
    async (reason) => {
      const harness = createHarness();
      harness.controller.setInterruptionBySpeaking(true);
      await harness.controller.start();
      harness.emitBridge({
        answer: "The retained answer",
        type: "transcript-retained",
      });
      harness.emitSession({
        connectionEpoch: 1,
        interruptionBySpeaking: true,
        itemId: "false-interruption",
        type: "input-speech-started",
      });
      harness.emitSession({
        key: {
          connectionEpoch: 1,
          contentIndex: 0,
          itemId: "false-interruption",
        },
        text: "Provisional words",
        type: "partial",
      });

      const key = {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "false-interruption",
      };
      if (reason === "failed") {
        harness.emitSession({ key, type: "transcription-failed" });
        harness.emitBridge({ reason, type: "transcript-rejected" });
      } else {
        harness.emitBridge({ reason, type: "transcript-rejected" });
        harness.emitSession({ key, text: " ", type: "completed" });
      }

      expect(harness.controller.getSnapshot()).toMatchObject({
        inputNotice: "answer-pending",
        partialText: "The retained answer",
      });
    },
  );

  test("keeps a retained answer visible through a later rejected transcript", async () => {
    const harness = createHarness();
    harness.controller.setInterruptionBySpeaking(true);
    await harness.controller.start();
    harness.emitBridge({
      answer: "The retained answer",
      type: "transcript-retained",
    });
    harness.emitSession({
      connectionEpoch: 1,
      interruptionBySpeaking: true,
      itemId: "false-echo",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "false-echo" },
      text: "Assistant echo",
      type: "partial",
    });
    harness.emitBridge({
      reason: "self-echo",
      type: "transcript-rejected",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "false-echo" },
      text: "Assistant echo",
      type: "completed",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      inputNotice: "answer-pending",
      partialText: "The retained answer",
    });
  });

  test("keeps completed display transcripts until submission and rejects late events", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-1",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
      text: "First answer",
      type: "partial",
    });
    harness.emitBridge({
      answer: "First answer",
      deliveryId: "call-1",
      type: "submission-started",
    });
    harness.emitBridge({
      deliveryId: "call-1",
      segments: [question("ask-2", "Who acts next?")],
      type: "canonical-response-ready",
    });

    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
      text: "Late previous answer",
      type: "partial",
    });
    expect(harness.controller.getSnapshot().partialText).toBe("");

    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-2",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-2" },
      text: "Second answer",
      type: "partial",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-2" },
      text: "Second answer complete",
      type: "completed",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      lastCommittedText: "First answer",
      partialText: "Second answer complete",
    });
  });

  test("rejects a stale transcription failure after reconnect", async () => {
    const harness = createHarness();
    await harness.controller.start();
    await harness.controller.reconnect();
    harness.emitSession({
      connectionEpoch: 2,
      itemId: "reused-item-id",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: {
        connectionEpoch: 2,
        contentIndex: 0,
        itemId: "reused-item-id",
      },
      text: "Current answer",
      type: "partial",
    });

    harness.emitSession({
      key: {
        connectionEpoch: 1,
        contentIndex: 0,
        itemId: "reused-item-id",
      },
      type: "transcription-failed",
    });

    expect(harness.controller.getSnapshot().partialText).toBe("Current answer");
  });

  test("pauses and resumes input without ending the connection", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-1",
      speechRequestId: "speech-1",
      type: "output-started",
    });

    harness.controller.pause();

    expect(harness.session.cancelOutput).toHaveBeenCalledOnce();
    expect(harness.session.disconnect).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connected",
      input: "paused",
      microphoneEnabled: false,
      output: "interrupted",
    });

    await harness.controller.resume();
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
    });
  });

  test("reuses pending output cancellation across paused chat updates", async () => {
    const harness = createHarness();
    let finishCancellation: (() => void) | undefined;
    harness.session.cancelOutput.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishCancellation = resolve;
        }),
    );
    await harness.controller.start();
    harness.controller.pause();
    const listener = vi.fn();
    harness.controller.subscribe(listener);
    const update = {
      canAcceptInterviewAnswer: true,
      canonicalSegments: [],
      status: "ready" as const,
    };

    harness.controller.updateChat(update);
    harness.controller.updateChat(update);

    expect(harness.session.cancelOutput).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();

    finishCancellation?.();
    await vi.waitFor(() =>
      expect(harness.bridge.completeTurnHandoff).toHaveBeenCalledOnce(),
    );
  });

  test("mutes capture without interrupting what the interviewer is saying", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-1",
      speechRequestId: "speech-1",
      type: "output-started",
    });

    harness.controller.setMicrophoneMuted(true);

    expect(harness.session.cancelOutput).not.toHaveBeenCalled();
    expect(harness.bridge.stop).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: false,
      microphoneLevel: 0,
      output: "speaking",
    });

    harness.emitSession({ level: 0.8, type: "microphone-level" });
    expect(harness.controller.getSnapshot().microphoneLevel).toBe(0);

    harness.controller.setMicrophoneMuted(false);
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
    });
  });

  test("forwards speaker settings and resets them on each new connection", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.session.setMicrophoneEnabled.mockClear();
    harness.session.cancelOutput.mockClear();
    harness.bridge.cancelPendingSpeech.mockClear();

    harness.controller.setSpeakerMuted(true);
    harness.controller.setSpeakerVolume(1.5);
    harness.controller.setSpeakerVolume(-0.2);

    expect(harness.session.setSpeakerMuted).toHaveBeenLastCalledWith(true);
    expect(harness.session.setSpeakerVolume.mock.calls.slice(-2)).toEqual([
      [1],
      [0],
    ]);
    expect(harness.controller.getSnapshot()).toMatchObject({
      speakerMuted: true,
      speakerVolume: 0,
    });
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(harness.session.cancelOutput).not.toHaveBeenCalled();
    expect(harness.bridge.cancelPendingSpeech).not.toHaveBeenCalled();

    await harness.controller.reconnect();
    expect(harness.session.setSpeakerMuted).toHaveBeenLastCalledWith(false);
    expect(harness.session.setSpeakerVolume).toHaveBeenLastCalledWith(1);
    expect(harness.controller.getSnapshot()).toMatchObject({
      speakerMuted: false,
      speakerVolume: 1,
    });

    harness.controller.setSpeakerMuted(true);
    harness.controller.setSpeakerVolume(0.4);
    await harness.controller.end();
    await harness.controller.start();
    expect(harness.controller.getSnapshot()).toMatchObject({
      speakerMuted: false,
      speakerVolume: 1,
    });
  });

  test("ignores speaker settings unless Realtime is connected", async () => {
    const harness = createHarness();

    harness.controller.setSpeakerMuted(true);
    harness.controller.setSpeakerVolume(0.4);
    expect(harness.session.setSpeakerMuted).not.toHaveBeenCalled();
    expect(harness.session.setSpeakerVolume).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      speakerMuted: false,
      speakerVolume: 1,
    });

    let finishConnection: ((epoch: number) => void) | undefined;
    harness.session.connect.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          finishConnection = resolve;
        }),
    );
    const start = harness.controller.start();
    harness.session.setSpeakerMuted.mockClear();
    harness.session.setSpeakerVolume.mockClear();

    harness.controller.setSpeakerMuted(true);
    harness.controller.setSpeakerVolume(0.4);
    expect(harness.session.setSpeakerMuted).not.toHaveBeenCalled();
    expect(harness.session.setSpeakerVolume).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connecting",
      speakerMuted: false,
      speakerVolume: 1,
    });

    finishConnection?.(1);
    await start;
    harness.emitSession({
      code: "network",
      message: "Voice connection unavailable.",
      requestId: "request-speaker",
      type: "error",
    });
    harness.session.setSpeakerMuted.mockClear();
    harness.session.setSpeakerVolume.mockClear();

    harness.controller.setSpeakerMuted(true);
    harness.controller.setSpeakerVolume(0.4);
    expect(harness.session.setSpeakerMuted).not.toHaveBeenCalled();
    expect(harness.session.setSpeakerVolume).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "error",
      speakerMuted: false,
      speakerVolume: 1,
    });
  });

  test("ignores muting while the session is paused", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.controller.pause();
    harness.session.setMicrophoneEnabled.mockClear();

    harness.controller.setMicrophoneMuted(false);

    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "paused",
      microphoneEnabled: false,
    });
  });

  test("latches pause while connecting and requires an explicit resume", async () => {
    const harness = createHarness();
    let finishConnection: ((epoch: number) => void) | undefined;
    harness.session.connect.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          finishConnection = resolve;
        }),
    );

    const start = harness.controller.start();
    harness.controller.pause();
    finishConnection?.(1);
    await start;

    expect(harness.bridge.start).not.toHaveBeenCalled();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    expect(harness.session.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connected",
      input: "paused",
      microphoneEnabled: false,
      output: "idle",
    });

    await harness.controller.resume();
    expect(harness.bridge.start).toHaveBeenCalledWith(1);
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "listening",
      microphoneEnabled: true,
    });
  });

  test("keeps pending cancellation when output starts while paused", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.controller.pause();
    harness.session.cancelOutput.mockClear();
    const observedOutputs: string[] = [];
    harness.controller.subscribe(({ output }) => observedOutputs.push(output));

    harness.emitSession({
      connectionEpoch: 1,
      responseId: "response-after-pause",
      speechRequestId: "speech-after-pause",
      type: "output-started",
    });

    expect(harness.session.cancelOutput).not.toHaveBeenCalled();
    expect(observedOutputs).not.toContain("speaking");
    expect(harness.controller.getSnapshot()).toMatchObject({
      input: "paused",
      microphoneEnabled: false,
      output: "interrupted",
    });
  });

  test("ends all media and rejects events from the previous epoch", async () => {
    const harness = createHarness();
    await harness.controller.start();
    await harness.controller.end();
    harness.emitSession({
      connectionEpoch: 1,
      responseId: "stale-response",
      speechRequestId: "stale-speech",
      type: "output-started",
    });

    expect(harness.bridge.stop).toHaveBeenCalled();
    expect(harness.session.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(harness.session.disconnect).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "idle",
      input: "paused",
      microphoneEnabled: false,
      output: "idle",
    });
  });

  test("queues a restart until teardown completes", async () => {
    const harness = createHarness();
    await harness.controller.start();
    let finishDisconnect: (() => void) | undefined;
    harness.session.disconnect.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishDisconnect = () => resolve(undefined);
        }),
    );

    const ending = harness.controller.end();
    const restarting = harness.controller.start();

    expect(harness.controller.getSnapshot().connection).toBe("idle");
    expect(harness.session.connect).toHaveBeenCalledOnce();
    finishDisconnect?.();
    await Promise.all([ending, restarting]);

    expect(harness.session.connect).toHaveBeenCalledTimes(2);
    expect(harness.controller.getSnapshot().connection).toBe("connected");
  });

  test("cancels a queued restart when voice is ended again", async () => {
    const harness = createHarness();
    await harness.controller.start();
    let finishDisconnect: (() => void) | undefined;
    harness.session.disconnect.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishDisconnect = () => resolve(undefined);
        }),
    );

    const firstEnd = harness.controller.end();
    const restarting = harness.controller.start();
    const secondEnd = harness.controller.end();
    finishDisconnect?.();
    await Promise.all([firstEnd, restarting, secondEnd]);

    expect(harness.session.connect).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot().connection).toBe("idle");
  });

  test("reconnects with a new epoch", async () => {
    const harness = createHarness();
    await harness.controller.start();

    await harness.controller.reconnect();

    expect(harness.session.connect).toHaveBeenCalledTimes(2);
    expect(harness.bridge.start).toHaveBeenLastCalledWith(2);
    expect(harness.controller.getSnapshot().connection).toBe("connected");
  });

  test("keeps an unanswered question visible after reconnecting", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [
        question("ask-reconnect", "What happens after approval?"),
      ],
      questionSegment: markedQuestion(
        "ask-reconnect",
        "What happens after approval?",
      ),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitSession({
      code: "network",
      message: "Voice connection unavailable.",
      requestId: "request-reconnect",
      type: "error",
    });

    await harness.controller.reconnect();

    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connected",
      currentQuestion: "What happens after approval?",
    });
    expect(harness.session.connect).toHaveBeenCalledTimes(2);
  });

  test("keeps a question pending when answer submission fails before acceptance", async () => {
    const harness = createHarness();
    harness.controller.updateChat({
      canAcceptInterviewAnswer: true,
      canonicalSegments: [
        question("ask-failed-delivery", "What happens after approval?"),
      ],
      questionSegment: markedQuestion(
        "ask-failed-delivery",
        "What happens after approval?",
      ),
      status: "ready",
    });
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "call-1",
      type: "submission-started",
    });
    harness.emitBridge({
      code: "interview-submission",
      message: "Answer submission failed.",
      type: "error",
    });

    await harness.controller.reconnect();

    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "connected",
      currentQuestion: "What happens after approval?",
    });
    expect(harness.session.connect).toHaveBeenCalledTimes(2);
  });

  test.each([
    {
      code: "admission-rejected" as const,
      failure: { kind: "rejected", status: 403 } as const,
      message: "Brunch rejected the message before admission (HTTP 403).",
    },
    {
      code: "admission-conflict" as const,
      failure: {
        kind: "submission-conflict",
        status: 409,
        submissionId: "submission-existing",
      } as const,
      message:
        "The delivery key already belongs to admitted submission submission-existing; the changed payload was not admitted.",
    },
    {
      code: "admission-ambiguous" as const,
      failure: { kind: "ambiguous" } as const,
      message:
        "Brunch may have accepted the message, but admission could not be confirmed. Reopen the conversation before trying again.",
    },
    {
      code: "admission-aborted" as const,
      failure: { kind: "aborted", requestSent: true } as const,
      message: "The local chat submission was cancelled.",
    },
  ])("surfaces $failure.kind admission safely", async (admissionFailure) => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitBridge({
      answer: "The supervisor approves it.",
      deliveryId: "voice-turn-1",
      type: "submission-started",
    });

    harness.emitBridge({ ...admissionFailure, type: "error" });

    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "error",
      errorCode: admissionFailure.code,
      errorMessage: admissionFailure.message,
      lastAnswerDelivery: "failed",
    });
  });

  test("clears a provisional transcript when the interview fails", async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.emitSession({
      connectionEpoch: 1,
      itemId: "item-1",
      type: "input-speech-started",
    });
    harness.emitSession({
      key: { connectionEpoch: 1, contentIndex: 0, itemId: "item-1" },
      text: "Battery charger workflow",
      type: "partial",
    });
    expect(harness.controller.getSnapshot().partialText).toBe(
      "Battery charger workflow",
    );

    harness.emitBridge({
      code: "interview-correlation",
      message: "The interview could not continue.",
      type: "error",
    });

    expect(harness.controller.getSnapshot()).toMatchObject({
      connection: "error",
      errorCode: "interview-correlation",
      microphoneEnabled: false,
      partialText: "",
    });
  });

  test("fails closed on session, bridge, and startup failures", async () => {
    const sessionFailure = createHarness();
    await sessionFailure.controller.start();
    sessionFailure.emitSession({
      code: "network",
      message: "Voice connection unavailable.",
      requestId: "request-1",
      type: "error",
    });
    expect(sessionFailure.controller.getSnapshot()).toMatchObject({
      connection: "error",
      errorCode: "network",
      input: "paused",
      microphoneEnabled: false,
    });

    const bridgeFailure = createHarness();
    await bridgeFailure.controller.start();
    bridgeFailure.emitBridge({
      answer: "Pending answer",
      deliveryId: "call-1",
      type: "submission-started",
    });
    bridgeFailure.emitBridge({
      code: "interview-correlation",
      message: "Stale tool call.",
      type: "error",
    });
    expect(bridgeFailure.controller.getSnapshot()).toMatchObject({
      connection: "error",
      errorCode: "interview-correlation",
      errorMessage: "Stale tool call.",
      lastAnswerDelivery: "failed",
    });

    const startupFailure = createHarness();
    startupFailure.session.connect.mockRejectedValueOnce(
      new VoiceError("connection", "microphone-permission", "request-2"),
    );
    await startupFailure.controller.start();
    expect(startupFailure.controller.getSnapshot()).toMatchObject({
      connection: "error",
      errorCode: "microphone-permission",
      errorRequestId: "request-2",
    });
  });
});
