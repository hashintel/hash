import {
  createVoiceRequestId,
  VoiceError,
  VOICE_REQUEST_ID_HEADER,
  voiceDiagnosticOutcome,
  voiceDurationMs,
  voiceErrorFromResponse,
  voiceErrorMessage,
  type VoiceDiagnosticReporter,
  type VoiceErrorCode,
  type VoiceOperation,
} from "../../../contracts/voice/voice-diagnostics";
import { voicePreferenceHeader } from "../../../contracts/voice/voice-settings";
import { buildVoiceTranscriptionPrompt } from "../../../contracts/voice/voice-transcription";
import {
  encodeVoiceWords,
  voiceWordsHeader,
  type VoiceWord,
} from "../../../contracts/voice/voice-words";

import type { CanonicalSpeechSegment } from "../live/canonical-speech";
import type { VoiceAudioSettings } from "../session/voice-audio-settings";

export interface OpenAIRealtimeTranscriptKey {
  readonly connectionEpoch: number;
  readonly contentIndex: number;
  readonly itemId: string;
}

export type OpenAIRealtimeSessionEvent =
  | {
      readonly key: OpenAIRealtimeTranscriptKey;
      readonly text: string;
      readonly type: "partial" | "completed";
    }
  | {
      readonly key: OpenAIRealtimeTranscriptKey;
      readonly type: "transcription-failed";
    }
  | { readonly level: number; readonly type: "microphone-level" }
  | {
      readonly connectionEpoch: number;
      readonly itemId: string;
      readonly type: "input-speech-started";
      /** Capture was accepted with interruption by speaking enabled. */
      readonly interruptionBySpeaking?: true;
    }
  | {
      readonly connectionEpoch: number;
      readonly itemId: string;
      readonly type: "input-speech-stopped";
    }
  | {
      readonly connectionEpoch: number;
      readonly responseId: string;
      readonly speechRequestId: string;
      /** Exact canonical text for this playback, never generated audio text. */
      readonly canonicalText?: readonly string[];
      readonly type: "output-started";
    }
  | {
      readonly connectionEpoch: number;
      readonly speechRequestId: string;
      readonly type: "canonical-speech-requested";
    }
  | {
      readonly connectionEpoch: number;
      readonly responseId: string;
      readonly type: "output-stopped";
    }
  | {
      readonly connectionEpoch: number;
      readonly responseId: string;
      /** Present when interruption ends a request before playback starts. */
      readonly speechRequestId?: string;
      readonly type: "output-interrupted";
    }
  | {
      readonly connectionEpoch: number;
      readonly playbackExpected: boolean;
      /** Absent when a cancelled response.create was rejected before creation. */
      readonly responseId?: string;
      readonly speechRequestId?: string;
      readonly status: "cancelled" | "completed" | "failed" | "incomplete";
      readonly type: "response-terminal";
    }
  | {
      readonly code: VoiceErrorCode;
      readonly message: string;
      readonly requestId: string;
      readonly type: "error";
    };

interface RemoteAudio {
  setSinkId?: (deviceId: string) => Promise<void>;
  autoplay: boolean;
  muted: boolean;
  srcObject: HTMLMediaElement["srcObject"];
  volume: number;
  pause(): void;
  play(): Promise<void>;
}

interface OpenAIRealtimeSessionDependencies {
  readonly readWords?: () => readonly VoiceWord[];
  readonly audioSettings?: VoiceAudioSettings;
  readonly cancelAnimationFrame: (handle: number) => void;
  readonly connectionTimeoutMs: number;
  readonly createAudioContext: () => AudioContext;
  readonly createRemoteAudio: () => RemoteAudio;
  readonly createRequestId?: () => string;
  readonly createPeerConnection: () => RTCPeerConnection;
  readonly fetch: typeof globalThis.fetch;
  readonly getUserMedia: (
    constraints: MediaStreamConstraints,
  ) => Promise<MediaStream>;
  readonly now?: () => number;
  readonly reportDiagnostic?: VoiceDiagnosticReporter;
  readonly requestAnimationFrame: (callback: FrameRequestCallback) => number;
}

interface RequestTiming {
  readonly requestId: string;
  readonly startedAt: number;
}

interface SpeechTiming extends RequestTiming {
  readonly canonicalText: readonly string[];
}

interface CanonicalSpeechRequest {
  ownershipAnnounced: boolean;
  readonly response: Record<string, unknown>;
  readonly speechRequestId: string;
}

type PendingClientEvent =
  | {
      readonly kind: "response-cancel";
      readonly responseId: string;
    }
  | {
      readonly kind: "response-create";
      readonly request: CanonicalSpeechRequest;
      readonly responseTerminalSequence: number;
    };

type SessionListener = (event: OpenAIRealtimeSessionEvent) => void;
type ResponseTerminalStatus = Extract<
  OpenAIRealtimeSessionEvent,
  { type: "response-terminal" }
>["status"];

const CANONICAL_RESPONSE_INSTRUCTIONS =
  "Speak only the response_text strings supplied by Petrinaut, in array order and verbatim. Deliver them as a warm, calm, curious, confident, concise, and professionally neutral expert interviewer, at a measured conversational pace with natural emphasis. Never sound robotic, fawning, rushed, overenthusiastic, or patronizing. Do not add, remove, paraphrase, acknowledge, or explain anything.";
const MAX_CANONICAL_SEGMENTS = 64;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

const nonNegativeInteger = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;

const responseContainsAudio = (output: unknown[]): boolean =>
  output.some((item) => {
    const outputItem = asRecord(item);
    if (outputItem?.type !== "message" || !Array.isArray(outputItem.content)) {
      return false;
    }
    return outputItem.content.some(
      (contentItem) =>
        asRecord(contentItem)?.type === "output_audio" ||
        asRecord(contentItem)?.type === "audio",
    );
  });

const parseRealtimeEvent = (value: unknown): Record<string, unknown> | null => {
  if (typeof value !== "string") {
    return null;
  }
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return null;
  }
};

const stopStream = (stream: MediaStream): void => {
  for (const track of stream.getTracks()) {
    track.stop();
  }
};

const waitForAbort = <Value>(
  promise: Promise<Value>,
  signal: AbortSignal,
): Promise<Value> => {
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const handleAbort = () => reject(signal.reason);
    signal.addEventListener("abort", handleAbort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", handleAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", handleAbort);
        reject(error);
      },
    );
  });
};

export class OpenAIRealtimeSession {
  readonly #acceptedInputItemIds = new Set<string>();
  readonly #dependencies: OpenAIRealtimeSessionDependencies;
  readonly #activeResponseIds = new Set<string>();
  readonly #listeners = new Set<SessionListener>();
  readonly #authorizedResponseIds = new Set<string>();
  readonly #cancelledCanonicalResponseIds = new Set<string>();
  readonly #cancelledSpeechRequestIds = new Set<string>();
  readonly #cancelOutputAwaitingRequestIds = new Set<string>();
  readonly #cancelOutputAwaitingResponseIds = new Set<string>();
  readonly #canonicalResponseIds = new Set<string>();
  readonly #canonicalSpeechQueue: CanonicalSpeechRequest[] = [];
  readonly #completedResponseCancelEventIds = new Set<string>();
  readonly #pendingClientEvents = new Map<string, PendingClientEvent>();
  readonly #pendingSpeechRequests = new Map<string, SpeechTiming>();
  readonly #playbackOverlappingInputItemIds = new Set<string>();
  readonly #remoteStreams = new Set<MediaStream>();
  readonly #responseSpeechRequestIds = new Map<string, string>();
  readonly #seenInputItemIds = new Set<string>();
  readonly #speechRequestIds = new Map<string, string>();
  readonly #speechTimings = new Map<string, SpeechTiming>();
  readonly #stoppedInputItemIds = new Set<string>();
  readonly #terminalCanonicalResponseIds = new Set<string>();
  readonly #transcriptionTimings = new Map<string, RequestTiming>();
  #abortController: AbortController | null = null;
  #activeEpoch: number | null = null;
  #analyser: AnalyserNode | null = null;
  #audioContext: AudioContext | null = null;
  #connected = false;
  #connectedAt: number | null = null;
  #clientEventSequence = 0;
  #cancelOutputAwaitingInputBufferClear = false;
  #cancelOutputAwaitingOutputBufferClear = false;
  #cancelOutputPromise: Promise<void> | null = null;
  #cancelOutputResolve: (() => void) | null = null;
  #connectionRequestId: string | null = null;
  #dataChannel: RTCDataChannel | null = null;
  #epoch = 0;
  #mediaStream: MediaStream | null = null;
  #messageListener: ((event: MessageEvent<unknown>) => void) | null = null;
  #meterFrame: number | null = null;
  #meterHasSample = false;
  #meterLevel = 0;
  #meterSamples: Uint8Array<ArrayBuffer> | null = null;
  #interruptionBySpeaking = false;
  #microphoneRequested = false;
  #microphoneTrack: MediaStreamTrack | null = null;
  #peerConnection: RTCPeerConnection | null = null;
  #remoteAudio: RemoteAudio | null = null;
  #speakerMuted = false;
  #speakerVolume = 1;
  #voice = "marin";
  #wordsHeader: string | undefined;
  #transcriptionPrompt = buildVoiceTranscriptionPrompt([]);
  #speed = 1;
  #responseCreateEventId: string | null = null;
  #responseTerminalSequence = 0;
  #speakingResponseId: string | null = null;
  #speakingInputItemId: string | null = null;
  #speechRequestSequence = 0;
  #unexpectedCloseListener: (() => void) | null = null;
  #waitingForResponseTerminal = false;

  public constructor(dependencies: OpenAIRealtimeSessionDependencies) {
    this.#dependencies = dependencies;
  }

  public subscribe(listener: SessionListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  public async connect(): Promise<number> {
    this.#releaseResources();
    const words = this.#dependencies.readWords?.() ?? [];
    this.#wordsHeader = encodeVoiceWords(words);
    this.#transcriptionPrompt = buildVoiceTranscriptionPrompt(words);
    this.#voice = this.#dependencies.audioSettings?.startSession() ?? "marin";
    this.#speed = 1;
    const requestId =
      this.#dependencies.createRequestId?.() ?? createVoiceRequestId();
    const startedAt = this.#now();
    const connectionEpoch = ++this.#epoch;
    this.#activeEpoch = connectionEpoch;
    this.#connectionRequestId = requestId;
    const abortController = new AbortController();
    this.#abortController = abortController;
    const timeoutError = new DOMException(
      "Connection timed out",
      "TimeoutError",
    );
    const timeout = globalThis.setTimeout(
      () => abortController.abort(timeoutError),
      this.#dependencies.connectionTimeoutMs,
    );

    try {
      this.#initializeOptionalMeter();
      const mediaStream = await this.#getMediaStream(
        abortController.signal,
        requestId,
        connectionEpoch,
      );
      this.#mediaStream = mediaStream;
      const [microphoneTrack] = mediaStream.getAudioTracks();
      if (!microphoneTrack) {
        throw new VoiceError("connection", "microphone-device", requestId);
      }
      microphoneTrack.enabled = false;
      this.#microphoneTrack = microphoneTrack;
      if (this.#audioContext) {
        try {
          this.#initializeMeter(this.#audioContext, mediaStream);
        } catch {
          this.#releaseMeterResources();
        }
      }

      const peerConnection = this.#dependencies.createPeerConnection();
      this.#peerConnection = peerConnection;
      this.#remoteAudio = this.#dependencies.createRemoteAudio();
      this.#remoteAudio.autoplay = true;
      this.#remoteAudio.muted = this.#speakerMuted;
      this.#remoteAudio.volume = this.#speakerVolume;
      peerConnection.ontrack = (event) => {
        if (
          this.#activeEpoch !== connectionEpoch ||
          event.track.kind !== "audio"
        ) {
          return;
        }
        const [stream] = event.streams;
        if (!stream || !this.#remoteAudio) {
          return;
        }
        this.#remoteStreams.add(stream);
        this.#remoteAudio.srcObject = stream;
        try {
          void this.#remoteAudio.play().catch(() => undefined);
        } catch {
          // Autoplay remains enabled; the media element will retry on audio.
        }
      };
      peerConnection.addTrack(microphoneTrack, mediaStream);
      peerConnection.onconnectionstatechange = () => {
        if (
          this.#activeEpoch === connectionEpoch &&
          peerConnection.connectionState === "failed"
        ) {
          this.#handleConnectionFailure("network", "connection");
        }
      };

      const dataChannel = peerConnection.createDataChannel("oai-events");
      this.#dataChannel = dataChannel;
      this.#installDataChannelListeners(dataChannel, connectionEpoch);

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      const offerSdp = peerConnection.localDescription?.sdp ?? offer.sdp;
      if (!offerSdp) {
        throw new VoiceError("connection", "invalid-response", requestId);
      }
      const response = await this.#requestRealtimeCall(
        offerSdp,
        abortController.signal,
        requestId,
      );
      let answerSdp: string;
      try {
        answerSdp = await response.text();
      } catch (error) {
        if (abortController.signal.aborted) throw error;
        throw new VoiceError("connection", "network", requestId);
      }
      if (!answerSdp.trim() || !answerSdp.trimStart().startsWith("v=0")) {
        throw new VoiceError("connection", "invalid-response", requestId);
      }
      await peerConnection.setRemoteDescription({
        sdp: answerSdp,
        type: "answer",
      });
      await this.#waitForDataChannelOpen(
        dataChannel,
        abortController.signal,
        requestId,
      );
      if (abortController.signal.aborted) {
        throw abortController.signal.reason;
      }
      if (this.#activeEpoch !== connectionEpoch) {
        throw new VoiceError("connection", "request-aborted", requestId);
      }

      this.#connected = true;
      this.#connectedAt = this.#now();
      this.#dependencies.audioSettings?.attach({
        stream: mediaStream,
        audio: this.#remoteAudio,
        senders: peerConnection
          .getSenders()
          .filter((sender) => sender.track?.kind === "audio"),
        replaceMicrophone: (stream) => {
          this.#mediaStream = stream;
          this.#microphoneTrack = stream.getAudioTracks()[0] ?? null;
          this.#releaseMeterResources();
          this.#initializeOptionalMeter();
          if (this.#audioContext) {
            try {
              this.#initializeMeter(this.#audioContext, stream);
            } catch {
              this.#releaseMeterResources();
            }
          }
          this.#syncMicrophoneTrack();
        },
      });
      this.#reportDiagnostic("connection", requestId, startedAt);
      return connectionEpoch;
    } catch (error) {
      const abortReason: unknown = abortController.signal.reason;
      const voiceError =
        abortReason === timeoutError
          ? new VoiceError("connection", "timeout", requestId)
          : abortReason instanceof VoiceError
            ? abortReason
            : error instanceof VoiceError
              ? error
              : abortController.signal.aborted ||
                  (error instanceof DOMException && error.name === "AbortError")
                ? new VoiceError("connection", "request-aborted", requestId)
                : new VoiceError("connection", "invalid-response", requestId);
      if (this.#activeEpoch === connectionEpoch) {
        this.#releaseResources();
      }
      this.#reportDiagnostic(
        "connection",
        requestId,
        startedAt,
        voiceError.code,
      );
      throw voiceError;
    } finally {
      globalThis.clearTimeout(timeout);
      if (this.#abortController === abortController) {
        this.#abortController = null;
      }
    }
  }

  public setMicrophoneEnabled(enabled: boolean): void {
    this.#microphoneRequested = enabled && this.#connected;
    this.#syncMicrophoneTrack();
  }

  public setSpeakerMuted(muted: boolean): void {
    this.#speakerMuted = muted;
    if (this.#remoteAudio) this.#remoteAudio.muted = muted;
  }

  public setSpeakerVolume(volume: number): void {
    this.#speakerVolume = Math.min(1, Math.max(0, volume));
    if (this.#remoteAudio) this.#remoteAudio.volume = this.#speakerVolume;
  }

  public setInterruptionBySpeaking(enabled: boolean): void {
    this.#interruptionBySpeaking = enabled;
    this.#syncMicrophoneTrack();
  }

  /** Cancel only assistant output; the utterance which caused this stays alive. */
  #interruptOutputBySpeaking(): void {
    for (const request of this.#canonicalSpeechQueue.splice(0)) {
      this.#settleCancelledSpeechRequest(request);
    }
    if (this.#responseCreateEventId !== null) {
      const pending = this.#pendingClientEvents.get(
        this.#responseCreateEventId,
      );
      if (pending?.kind === "response-create") {
        this.#cancelledSpeechRequestIds.add(pending.request.speechRequestId);
      }
    }
    let cancelledOutput = false;
    for (const responseId of this.#canonicalResponseIds) {
      const responseIsActive = this.#activeResponseIds.has(responseId);
      const responseHasBufferedOutput =
        this.#terminalCanonicalResponseIds.has(responseId) ||
        this.#speakingResponseId === responseId;
      if (
        this.#cancelledCanonicalResponseIds.has(responseId) ||
        (!responseIsActive && !responseHasBufferedOutput)
      ) {
        continue;
      }
      this.#cancelledCanonicalResponseIds.add(responseId);
      if (responseIsActive) {
        this.#cancelResponse(responseId);
      }
      cancelledOutput = true;
    }
    if (cancelledOutput) this.#send({ type: "output_audio_buffer.clear" });
  }

  public speakCanonical(segments: CanonicalSpeechSegment[]): void {
    this.#requestCanonicalSpeech(segments, true);
  }

  public cancelOutput(): Promise<void> {
    if (!this.#connected || this.#dataChannel?.readyState !== "open") {
      return Promise.resolve();
    }
    if (this.#cancelOutputPromise) {
      return this.#cancelOutputPromise;
    }

    const cancelOutputPromise = new Promise<void>((resolve) => {
      this.#cancelOutputResolve = resolve;
    });
    this.#cancelOutputPromise = cancelOutputPromise;
    this.#cancelOutputAwaitingInputBufferClear = true;
    this.#cancelOutputAwaitingOutputBufferClear =
      this.#authorizedResponseIds.size > 0 ||
      this.#terminalCanonicalResponseIds.size > 0 ||
      this.#speakingResponseId !== null;
    for (const itemId of this.#acceptedInputItemIds) {
      this.#playbackOverlappingInputItemIds.add(itemId);
    }
    this.#acceptedInputItemIds.clear();
    this.#stoppedInputItemIds.clear();
    this.#speakingInputItemId = null;
    this.#syncMicrophoneTrack();

    try {
      this.#send({ type: "input_audio_buffer.clear" });

      for (const request of this.#canonicalSpeechQueue.splice(0)) {
        this.#settleCancelledSpeechRequest(request);
      }

      if (this.#responseCreateEventId !== null) {
        const pendingEvent = this.#pendingClientEvents.get(
          this.#responseCreateEventId,
        );
        if (pendingEvent?.kind === "response-create") {
          this.#cancelledSpeechRequestIds.add(
            pendingEvent.request.speechRequestId,
          );
          this.#cancelOutputAwaitingRequestIds.add(
            pendingEvent.request.speechRequestId,
          );
        }
      }

      for (const responseId of this.#canonicalResponseIds) {
        if (
          this.#activeResponseIds.has(responseId) &&
          !this.#cancelledCanonicalResponseIds.has(responseId)
        ) {
          this.#cancelOutputAwaitingResponseIds.add(responseId);
          this.#cancelledCanonicalResponseIds.add(responseId);
          this.#cancelResponse(responseId);
        }
      }

      this.#send({ type: "output_audio_buffer.clear" });
    } catch {
      this.#finishOutputCancellation(true);
      this.#handleConnectionFailure("network", "speech");
    }

    this.#finishOutputCancellation();
    return cancelOutputPromise;
  }

  #cancelOutputResponse(responseId: string): void {
    if (this.#cancelOutputPromise) {
      this.#cancelOutputAwaitingOutputBufferClear = true;
    }
    this.#cancelResponse(responseId);
    this.#send({ type: "output_audio_buffer.clear" });
  }

  public async disconnect(): Promise<void> {
    this.#releaseResources();
  }

  #canonicalResponseText(segments: CanonicalSpeechSegment[]): string[] {
    const responseText = segments
      .slice(0, MAX_CANONICAL_SEGMENTS)
      .map(({ text }) => text);
    if (
      responseText.length === 0 ||
      responseText.length !== segments.length ||
      responseText.some((text) => text.trim().length === 0)
    ) {
      throw new VoiceError("speech", "invalid-response", "");
    }
    return responseText;
  }

  #requestCanonicalSpeech(
    segments: CanonicalSpeechSegment[],
    outOfBand: boolean,
  ): void {
    const responseText = this.#canonicalResponseText(segments);
    const speechRequestId = `canonical-${this.#activeEpoch}-${++this.#speechRequestSequence}`;
    this.#pendingSpeechRequests.set(speechRequestId, {
      canonicalText: responseText,
      requestId:
        this.#dependencies.createRequestId?.() ?? createVoiceRequestId(),
      startedAt: this.#now(),
    });
    const response = {
      ...(outOfBand
        ? {
            conversation: "none",
            input: [
              {
                type: "message",
                role: "system",
                content: [
                  {
                    type: "input_text",
                    text: JSON.stringify({ response_text: responseText }),
                  },
                ],
              },
            ],
          }
        : {}),
      instructions: CANONICAL_RESPONSE_INSTRUCTIONS,
      output_modalities: ["audio"],
      parallel_tool_calls: false,
      tool_choice: "none",
      tools: [],
      metadata: {
        petrinaut_kind: "canonical-speech",
        petrinaut_request_id: speechRequestId,
      },
    };
    const request = {
      ownershipAnnounced: false,
      response,
      speechRequestId,
    };
    this.#canonicalSpeechQueue.push(request);
    try {
      this.#sendNextCanonicalSpeech();
    } catch (error) {
      const queuedRequestIndex = this.#canonicalSpeechQueue.indexOf(request);
      if (queuedRequestIndex >= 0) {
        this.#canonicalSpeechQueue.splice(queuedRequestIndex, 1);
      }
      this.#pendingSpeechRequests.delete(speechRequestId);
      throw error;
    }
  }

  #cancelResponse(responseId: string): void {
    const eventId = this.#createClientEventId();
    this.#pendingClientEvents.set(eventId, {
      kind: "response-cancel",
      responseId,
    });
    try {
      this.#send({
        event_id: eventId,
        response_id: responseId,
        type: "response.cancel",
      });
    } catch (error) {
      this.#pendingClientEvents.delete(eventId);
      throw error;
    }
  }

  #createClientEventId(): string {
    return `petrinaut-${this.#activeEpoch}-${++this.#clientEventSequence}`;
  }

  #markUnfinishedInputItemsAsPlaybackOverlaps(): void {
    for (const itemId of this.#acceptedInputItemIds) {
      if (!this.#stoppedInputItemIds.has(itemId)) {
        this.#playbackOverlappingInputItemIds.add(itemId);
        this.#acceptedInputItemIds.delete(itemId);
      }
    }
  }

  #sendNextCanonicalSpeech(): void {
    if (
      this.#activeResponseIds.size > 0 ||
      this.#responseCreateEventId !== null ||
      this.#waitingForResponseTerminal ||
      this.#speakingInputItemId !== null
    ) {
      return;
    }
    const request = this.#canonicalSpeechQueue.shift();
    if (!request) {
      return;
    }

    const eventId = this.#createClientEventId();
    this.#responseCreateEventId = eventId;
    this.#pendingClientEvents.set(eventId, {
      kind: "response-create",
      request,
      responseTerminalSequence: this.#responseTerminalSequence,
    });
    if (!this.#interruptionBySpeaking) {
      this.#markUnfinishedInputItemsAsPlaybackOverlaps();
      this.#speakingInputItemId = null;
    }
    this.#syncMicrophoneTrack();
    try {
      const speed = this.#dependencies.audioSettings?.getSnapshot().speed ?? 1;
      if (speed !== this.#speed) {
        this.#send({
          type: "session.update",
          session: { type: "realtime", audio: { output: { speed } } },
        });
        this.#speed = speed;
      }
      this.#send({
        event_id: eventId,
        response: request.response,
        type: "response.create",
      });
      if (this.#activeEpoch !== null && !request.ownershipAnnounced) {
        request.ownershipAnnounced = true;
        this.#emit({
          connectionEpoch: this.#activeEpoch,
          speechRequestId: request.speechRequestId,
          type: "canonical-speech-requested",
        });
      }
    } catch (error) {
      this.#responseCreateEventId = null;
      this.#pendingClientEvents.delete(eventId);
      this.#syncMicrophoneTrack();
      throw error;
    }
  }

  #send(event: Record<string, unknown>): void {
    if (!this.#connected || this.#dataChannel?.readyState !== "open") {
      throw new VoiceError("connection", "network", "");
    }
    this.#dataChannel.send(JSON.stringify(event));
  }

  #handleMessage(event: MessageEvent<unknown>, connectionEpoch: number): void {
    const parsed = parseRealtimeEvent(event.data);
    if (!parsed || typeof parsed.type !== "string") {
      return;
    }
    if (parsed.type === "error") {
      this.#handleProviderError(parsed);
      return;
    }
    if (parsed.type === "response.created") {
      this.#handleResponseCreated(parsed);
      return;
    }
    if (parsed.type === "response.done") {
      this.#handleResponseDone(parsed, connectionEpoch);
      return;
    }
    if (parsed.type === "input_audio_buffer.cleared") {
      this.#acceptedInputItemIds.clear();
      this.#stoppedInputItemIds.clear();
      this.#speakingInputItemId = null;
      this.#cancelOutputAwaitingInputBufferClear = false;
      this.#finishOutputCancellation();
      return;
    }
    if (parsed.type === "input_audio_buffer.committed") {
      const itemId = nonEmptyString(parsed.item_id);
      if (itemId) this.#startTranscription(itemId);
      return;
    }
    if (parsed.type === "input_audio_buffer.speech_started") {
      const itemId = nonEmptyString(parsed.item_id);
      if (!itemId || nonNegativeInteger(parsed.audio_start_ms) === null) return;
      if (this.#seenInputItemIds.has(itemId)) return;
      this.#seenInputItemIds.add(itemId);
      if (
        (!this.#interruptionBySpeaking && this.#speakingResponseId) ||
        !this.#microphoneTrack?.enabled
      ) {
        this.#playbackOverlappingInputItemIds.add(itemId);
        return;
      }
      if (
        this.#acceptedInputItemIds.has(itemId) ||
        this.#playbackOverlappingInputItemIds.has(itemId)
      ) {
        return;
      }
      if (this.#speakingInputItemId !== null) {
        this.#playbackOverlappingInputItemIds.add(itemId);
        return;
      }
      this.#acceptedInputItemIds.add(itemId);
      this.#speakingInputItemId = itemId;
      if (this.#interruptionBySpeaking) {
        try {
          this.#interruptOutputBySpeaking();
        } catch {
          this.#handleConnectionFailure("network", "speech");
          return;
        }
      }
      this.#emit({
        ...(this.#interruptionBySpeaking
          ? { interruptionBySpeaking: true as const }
          : {}),
        connectionEpoch,
        itemId,
        type: "input-speech-started",
      });
      return;
    }
    if (parsed.type === "input_audio_buffer.speech_stopped") {
      const itemId = nonEmptyString(parsed.item_id);
      if (!itemId || nonNegativeInteger(parsed.audio_end_ms) === null) return;
      if (this.#playbackOverlappingInputItemIds.has(itemId)) return;
      if (this.#acceptedInputItemIds.has(itemId)) {
        this.#stoppedInputItemIds.add(itemId);
      }
      const shouldResumeCanonicalSpeech = this.#speakingInputItemId === itemId;
      if (this.#speakingInputItemId === itemId) {
        this.#speakingInputItemId = null;
      }
      this.#emit({
        connectionEpoch,
        itemId,
        type: "input-speech-stopped",
      });
      if (shouldResumeCanonicalSpeech) {
        this.#resumeCanonicalSpeechQueue();
      }
      return;
    }
    if (
      parsed.type === "output_audio_buffer.started" ||
      parsed.type === "output_audio_buffer.stopped" ||
      parsed.type === "output_audio_buffer.cleared"
    ) {
      this.#handleOutputBufferEvent(parsed, connectionEpoch);
      return;
    }
    if (
      parsed.type === "conversation.item.input_audio_transcription.delta" ||
      parsed.type === "conversation.item.input_audio_transcription.completed" ||
      parsed.type === "conversation.item.input_audio_transcription.failed"
    ) {
      this.#handleTranscriptEvent(parsed, connectionEpoch);
    }
  }

  #handleResponseCreated(event: Record<string, unknown>): void {
    const response = asRecord(event.response);
    const responseId = nonEmptyString(response?.id);
    if (!responseId) {
      return;
    }
    this.#activeResponseIds.add(responseId);
    const metadata = asRecord(response?.metadata);
    const speechRequestId = nonEmptyString(metadata?.petrinaut_request_id);
    if (metadata?.petrinaut_kind !== "canonical-speech" || !speechRequestId) {
      return;
    }
    if (this.#cancelOutputAwaitingRequestIds.delete(speechRequestId)) {
      this.#cancelOutputAwaitingResponseIds.add(responseId);
    }
    this.#completeResponseCreateEvent(speechRequestId);
    this.#canonicalResponseIds.add(responseId);
    this.#responseSpeechRequestIds.set(responseId, speechRequestId);
    if (this.#cancelledSpeechRequestIds.delete(speechRequestId)) {
      this.#cancelPendingSpeechRequest(speechRequestId);
      this.#cancelledCanonicalResponseIds.add(responseId);
      this.#cancelOutputResponse(responseId);
      return;
    }
    const timing = this.#pendingSpeechRequests.get(speechRequestId);
    if (!timing) {
      return;
    }
    this.#pendingSpeechRequests.delete(speechRequestId);
    this.#authorizedResponseIds.add(responseId);
    this.#speechRequestIds.set(responseId, speechRequestId);
    this.#speechTimings.set(responseId, timing);
  }

  #completeResponseCreateEvent(speechRequestId: string): void {
    if (!this.#responseCreateEventId) {
      return;
    }
    const pendingEvent = this.#pendingClientEvents.get(
      this.#responseCreateEventId,
    );
    if (
      pendingEvent?.kind !== "response-create" ||
      pendingEvent.request.speechRequestId !== speechRequestId
    ) {
      return;
    }
    this.#pendingClientEvents.delete(this.#responseCreateEventId);
    this.#responseCreateEventId = null;
  }

  #handleProviderError(event: Record<string, unknown>): void {
    const providerError = asRecord(event.error);
    const errorType = nonEmptyString(providerError?.type);
    const errorCode = nonEmptyString(providerError?.code);
    const sourceEventId = nonEmptyString(providerError?.event_id);
    const pendingEvent = sourceEventId
      ? this.#pendingClientEvents.get(sourceEventId)
      : undefined;
    const completedResponseCancel =
      sourceEventId !== null &&
      this.#completedResponseCancelEventIds.has(sourceEventId);

    if (
      errorType === "invalid_request_error" &&
      errorCode === "response_cancel_not_active" &&
      sourceEventId &&
      (pendingEvent?.kind === "response-cancel" || completedResponseCancel)
    ) {
      this.#pendingClientEvents.delete(sourceEventId);
      this.#completedResponseCancelEventIds.delete(sourceEventId);
      if (pendingEvent?.kind === "response-cancel") {
        this.#cancelOutputAwaitingResponseIds.delete(pendingEvent.responseId);
        this.#finishOutputCancellation();
      }
      return;
    }

    if (
      errorType === "invalid_request_error" &&
      errorCode === "conversation_already_has_active_response" &&
      pendingEvent?.kind === "response-create" &&
      sourceEventId
    ) {
      this.#pendingClientEvents.delete(sourceEventId);
      if (this.#responseCreateEventId === sourceEventId) {
        this.#responseCreateEventId = null;
      }
      if (
        this.#cancelledSpeechRequestIds.delete(
          pendingEvent.request.speechRequestId,
        )
      ) {
        const { speechRequestId } = pendingEvent.request;
        this.#cancelOutputAwaitingRequestIds.delete(speechRequestId);
        this.#settleCancelledSpeechRequest(pendingEvent.request);
        this.#finishOutputCancellation();
        this.#resumeCanonicalSpeechQueue();
        return;
      }
      this.#canonicalSpeechQueue.unshift(pendingEvent.request);
      this.#waitingForResponseTerminal =
        this.#responseTerminalSequence ===
        pendingEvent.responseTerminalSequence;
      this.#resumeCanonicalSpeechQueue();
      return;
    }

    this.#handleConnectionFailure("invalid-response", "connection");
  }

  #handleResponseDone(
    event: Record<string, unknown>,
    connectionEpoch: number,
  ): void {
    const response = asRecord(event.response);
    const responseId = nonEmptyString(response?.id);
    const status = response?.status;
    if (!response || !responseId || typeof status !== "string") {
      return;
    }
    if (
      status !== "completed" &&
      status !== "cancelled" &&
      status !== "failed" &&
      status !== "incomplete"
    ) {
      this.#handleConnectionFailure("invalid-response", "connection");
      return;
    }
    const terminalStatus = status as ResponseTerminalStatus;
    let playbackExpected = false;
    this.#responseTerminalSequence += 1;
    this.#activeResponseIds.delete(responseId);
    this.#cancelOutputAwaitingResponseIds.delete(responseId);
    this.#finishOutputCancellation();
    this.#clearResponseCancelEvents(responseId);
    this.#waitingForResponseTerminal = false;
    const speechRequestId = this.#responseSpeechRequestIds.get(responseId);
    this.#responseSpeechRequestIds.delete(responseId);
    const terminalEvent = {
      connectionEpoch,
      playbackExpected,
      responseId,
      ...(speechRequestId === undefined ? {} : { speechRequestId }),
      status: terminalStatus,
      type: "response-terminal" as const,
    };

    if (this.#cancelledCanonicalResponseIds.has(responseId)) {
      if (this.#speakingResponseId === responseId) {
        this.#emit({
          connectionEpoch,
          responseId,
          type: "output-interrupted",
        });
      }
      this.#emit(terminalEvent);
      this.#finishSpeech(responseId, "request-aborted");
      this.#resumeCanonicalSpeechQueue();
      return;
    }

    if (terminalStatus === "completed") {
      const output = response.output;
      if (!Array.isArray(output)) {
        this.#handleConnectionFailure("invalid-response", "connection");
        return;
      }
      if (output.some((item) => asRecord(item)?.type === "function_call")) {
        this.#handleConnectionFailure("invalid-response", "connection");
        return;
      }
      playbackExpected =
        this.#speakingResponseId === responseId ||
        responseContainsAudio(output);
      if (this.#authorizedResponseIds.has(responseId)) {
        if (playbackExpected) {
          this.#terminalCanonicalResponseIds.add(responseId);
        }
      }
      this.#emit({ ...terminalEvent, playbackExpected });
      if (this.#authorizedResponseIds.has(responseId) && !playbackExpected) {
        this.#finishSpeech(responseId);
      }
      this.#resumeCanonicalSpeechQueue();
      return;
    }
    if (terminalStatus === "cancelled") {
      if (this.#speakingResponseId === responseId) {
        this.#emit({
          connectionEpoch,
          responseId,
          type: "output-interrupted",
        });
      }
      this.#emit({ ...terminalEvent, playbackExpected });
      this.#finishSpeech(responseId, "request-aborted");
      this.#resumeCanonicalSpeechQueue();
      return;
    }
    this.#emit({ ...terminalEvent, playbackExpected });
    if (this.#authorizedResponseIds.has(responseId)) {
      this.#finishSpeech(responseId, "invalid-response");
    }
    this.#handleConnectionFailure("invalid-response", "connection");
  }

  #clearResponseCancelEvents(responseId: string): void {
    for (const [eventId, pendingEvent] of this.#pendingClientEvents) {
      if (
        pendingEvent.kind === "response-cancel" &&
        pendingEvent.responseId === responseId
      ) {
        this.#pendingClientEvents.delete(eventId);
        this.#completedResponseCancelEventIds.add(eventId);
      }
    }
  }

  #resumeCanonicalSpeechQueue(): void {
    try {
      this.#sendNextCanonicalSpeech();
    } catch {
      this.#handleConnectionFailure("network", "speech");
    }
  }

  #handleOutputBufferEvent(
    event: Record<string, unknown>,
    connectionEpoch: number,
  ): void {
    const responseId = nonEmptyString(event.response_id);
    if (!responseId) return;
    if (event.type === "output_audio_buffer.started") {
      if (this.#cancelledCanonicalResponseIds.has(responseId)) {
        if (this.#cancelOutputPromise) {
          this.#cancelOutputAwaitingOutputBufferClear = true;
        }
        this.#send({ type: "output_audio_buffer.clear" });
        return;
      }
      if (!this.#authorizedResponseIds.has(responseId)) {
        this.#cancelOutputResponse(responseId);
        this.#handleConnectionFailure("invalid-response", "connection");
        return;
      }
      if (!this.#interruptionBySpeaking) {
        this.#markUnfinishedInputItemsAsPlaybackOverlaps();
        this.#speakingInputItemId = null;
      }
      this.#speakingResponseId = responseId;
      this.#syncMicrophoneTrack();
      const speechRequestId = this.#speechRequestIds.get(responseId);
      if (!speechRequestId) {
        this.#handleConnectionFailure("invalid-response", "connection");
        return;
      }
      this.#emit({
        canonicalText: this.#speechTimings.get(responseId)?.canonicalText ?? [],
        connectionEpoch,
        responseId,
        speechRequestId,
        type: "output-started",
      });
      return;
    }
    const wasSpeaking = this.#speakingResponseId === responseId;
    const wasCleared = event.type === "output_audio_buffer.cleared";
    const speechRequestId = this.#speechRequestIds.get(responseId);
    const additionallyClearedResponses = wasCleared
      ? [...this.#terminalCanonicalResponseIds]
          .filter((terminalResponseId) => terminalResponseId !== responseId)
          .map((terminalResponseId) => ({
            responseId: terminalResponseId,
            speechRequestId: this.#speechRequestIds.get(terminalResponseId),
          }))
      : [];
    const interruptedBeforePlayback =
      wasCleared &&
      !wasSpeaking &&
      speechRequestId !== undefined &&
      this.#cancelledCanonicalResponseIds.has(responseId);
    this.#finishSpeech(
      responseId,
      wasCleared || this.#cancelledCanonicalResponseIds.has(responseId)
        ? "request-aborted"
        : undefined,
    );
    if (wasSpeaking) {
      this.#emit({
        connectionEpoch,
        responseId,
        type: wasCleared ? "output-interrupted" : "output-stopped",
      });
    } else if (interruptedBeforePlayback) {
      this.#emit({
        connectionEpoch,
        responseId,
        speechRequestId,
        type: "output-interrupted",
      });
    }
    for (const clearedResponse of additionallyClearedResponses) {
      this.#finishSpeech(clearedResponse.responseId, "request-aborted");
      this.#emit({
        connectionEpoch,
        ...clearedResponse,
        type: "output-interrupted",
      });
    }
    if (wasCleared && this.#cancelOutputAwaitingOutputBufferClear) {
      this.#cancelOutputAwaitingOutputBufferClear = false;
      this.#finishOutputCancellation();
    }
  }

  #handleTranscriptEvent(
    event: Record<string, unknown>,
    connectionEpoch: number,
  ): void {
    const itemId = nonEmptyString(event.item_id);
    const contentIndex = nonNegativeInteger(event.content_index);
    if (!itemId || contentIndex === null) return;
    const key = { connectionEpoch, contentIndex, itemId };
    const overlapsPlayback =
      this.#playbackOverlappingInputItemIds.has(itemId) ||
      !this.#acceptedInputItemIds.has(itemId);
    if (overlapsPlayback) {
      if (
        event.type ===
          "conversation.item.input_audio_transcription.completed" ||
        event.type === "conversation.item.input_audio_transcription.failed"
      ) {
        this.#finishTranscription(
          itemId,
          event.type === "conversation.item.input_audio_transcription.failed"
            ? "invalid-response"
            : undefined,
        );
        if (this.#finishTranscribedInputItem(itemId)) {
          this.#resumeCanonicalSpeechQueue();
        }
      }
      return;
    }
    this.#startTranscription(itemId);
    if (event.type === "conversation.item.input_audio_transcription.failed") {
      this.#finishTranscription(itemId, "invalid-response");
      const shouldResumeCanonicalSpeech =
        this.#finishTranscribedInputItem(itemId);
      this.#emit({ key, type: "transcription-failed" });
      if (shouldResumeCanonicalSpeech) {
        this.#resumeCanonicalSpeechQueue();
      }
      return;
    }
    const text =
      event.type === "conversation.item.input_audio_transcription.delta"
        ? event.delta
        : event.transcript;
    if (typeof text !== "string") return;
    let shouldResumeCanonicalSpeech = false;
    if (
      event.type === "conversation.item.input_audio_transcription.completed"
    ) {
      this.#finishTranscription(itemId);
      shouldResumeCanonicalSpeech = this.#finishTranscribedInputItem(itemId);
    }
    this.#emit({
      key,
      text,
      type:
        event.type === "conversation.item.input_audio_transcription.delta"
          ? "partial"
          : "completed",
    });
    if (shouldResumeCanonicalSpeech) {
      this.#resumeCanonicalSpeechQueue();
    }
  }

  #finishTranscribedInputItem(itemId: string): boolean {
    this.#acceptedInputItemIds.delete(itemId);
    this.#stoppedInputItemIds.delete(itemId);
    if (this.#speakingInputItemId !== itemId) {
      return false;
    }
    this.#speakingInputItemId = null;
    return true;
  }

  #cancelPendingSpeechRequest(speechRequestId: string): void {
    const timing = this.#pendingSpeechRequests.get(speechRequestId);
    if (!timing) {
      return;
    }
    this.#pendingSpeechRequests.delete(speechRequestId);
    this.#reportDiagnostic(
      "speech",
      timing.requestId,
      timing.startedAt,
      "request-aborted",
    );
  }

  #settleCancelledSpeechRequest(request: CanonicalSpeechRequest): void {
    this.#cancelPendingSpeechRequest(request.speechRequestId);
    if (!request.ownershipAnnounced || this.#activeEpoch === null) {
      return;
    }
    this.#emit({
      connectionEpoch: this.#activeEpoch,
      playbackExpected: false,
      speechRequestId: request.speechRequestId,
      status: "cancelled",
      type: "response-terminal",
    });
  }

  #finishSpeech(responseId: string, errorCode?: VoiceErrorCode): void {
    const timing = this.#speechTimings.get(responseId);
    if (timing) {
      this.#speechTimings.delete(responseId);
      this.#reportDiagnostic(
        "speech",
        timing.requestId,
        timing.startedAt,
        errorCode,
      );
    }
    this.#speechRequestIds.delete(responseId);
    this.#authorizedResponseIds.delete(responseId);
    this.#terminalCanonicalResponseIds.delete(responseId);
    if (this.#speakingResponseId === responseId) {
      this.#speakingResponseId = null;
    }
    this.#syncMicrophoneTrack();
  }

  #finishOutputCancellation(force = false): void {
    if (
      !this.#cancelOutputPromise ||
      (!force &&
        (this.#cancelOutputAwaitingInputBufferClear ||
          this.#cancelOutputAwaitingOutputBufferClear ||
          this.#cancelOutputAwaitingRequestIds.size > 0 ||
          this.#cancelOutputAwaitingResponseIds.size > 0))
    ) {
      return;
    }

    const resolve = this.#cancelOutputResolve;
    this.#cancelOutputPromise = null;
    this.#cancelOutputResolve = null;
    this.#cancelOutputAwaitingInputBufferClear = false;
    this.#cancelOutputAwaitingOutputBufferClear = false;
    this.#cancelOutputAwaitingRequestIds.clear();
    this.#cancelOutputAwaitingResponseIds.clear();
    this.#syncMicrophoneTrack();
    resolve?.();
  }

  #emit(event: OpenAIRealtimeSessionEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  #handleConnectionFailure(
    code: VoiceErrorCode,
    operation: VoiceOperation,
  ): void {
    const requestId =
      this.#connectionRequestId ??
      this.#dependencies.createRequestId?.() ??
      createVoiceRequestId();
    if (!this.#connected) {
      this.#abortController?.abort(new VoiceError(operation, code, requestId));
      return;
    }
    this.#reportDiagnostic(
      operation,
      requestId,
      this.#connectedAt ?? this.#now(),
      code,
    );
    this.#releaseResources();
    this.#emit({
      code,
      message: voiceErrorMessage(operation, code),
      requestId,
      type: "error",
    });
  }

  #initializeOptionalMeter(): void {
    try {
      const audioContext = this.#dependencies.createAudioContext();
      this.#audioContext = audioContext;
      if (audioContext.state === "suspended") {
        try {
          void audioContext.resume().catch(() => undefined);
        } catch {
          // Input metering is optional and must not block connection.
        }
      }
    } catch {
      // Input metering is optional and must not block connection.
    }
  }

  async #getMediaStream(
    signal: AbortSignal,
    requestId: string,
    connectionEpoch: number,
  ): Promise<MediaStream> {
    try {
      const promise = this.#dependencies.getUserMedia({
        audio: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      void promise.then(
        (lateStream) => {
          if (this.#activeEpoch !== connectionEpoch) stopStream(lateStream);
        },
        () => undefined,
      );
      return await waitForAbort(promise, signal);
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "NotAllowedError" || error.name === "SecurityError")
      ) {
        throw new VoiceError("connection", "microphone-permission", requestId);
      }
      if (signal.aborted) throw error;
      throw new VoiceError("connection", "microphone-device", requestId);
    }
  }

  public getTranscriptionPrompt(): string {
    return this.#transcriptionPrompt;
  }

  async #requestRealtimeCall(
    offerSdp: string,
    signal: AbortSignal,
    requestId: string,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.#dependencies.fetch("/api/voice/realtime-call", {
        body: offerSdp,
        headers: {
          "content-type": "application/sdp",
          ...(this.#wordsHeader === undefined
            ? {}
            : { [voiceWordsHeader]: this.#wordsHeader }),
          [voicePreferenceHeader]: this.#voice,
          [VOICE_REQUEST_ID_HEADER]: requestId,
        },
        method: "POST",
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new VoiceError("connection", "network", requestId);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw voiceErrorFromResponse(response, "connection", requestId);
    }
    const contentType = response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== "application/sdp") {
      await response.body?.cancel();
      throw new VoiceError("connection", "invalid-response", requestId);
    }
    return response;
  }

  #installDataChannelListeners(
    dataChannel: RTCDataChannel,
    connectionEpoch: number,
  ): void {
    const messageListener = (event: MessageEvent<unknown>) => {
      if (this.#activeEpoch === connectionEpoch) {
        this.#handleMessage(event, connectionEpoch);
      }
    };
    const unexpectedCloseListener = () => {
      if (this.#activeEpoch === connectionEpoch && this.#connected) {
        this.#handleConnectionFailure("network", "connection");
      }
    };
    this.#messageListener = messageListener;
    this.#unexpectedCloseListener = unexpectedCloseListener;
    dataChannel.addEventListener("message", messageListener);
    dataChannel.addEventListener("close", unexpectedCloseListener);
    dataChannel.addEventListener("error", unexpectedCloseListener);
  }

  #initializeMeter(audioContext: AudioContext, stream: MediaStream): void {
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    this.#analyser = analyser;
    this.#meterSamples = new Uint8Array(analyser.fftSize);
  }

  #startMeter(): void {
    if (this.#meterFrame !== null || !this.#analyser || !this.#meterSamples) {
      return;
    }
    const sample = () => {
      if (
        !this.#microphoneTrack?.enabled ||
        !this.#analyser ||
        !this.#meterSamples
      ) {
        this.#stopMeter();
        return;
      }
      this.#analyser.getByteTimeDomainData(this.#meterSamples);
      let squaredTotal = 0;
      for (const value of this.#meterSamples) {
        const normalized = (value - 128) / 128;
        squaredTotal += normalized * normalized;
      }
      const level =
        Math.round(
          Math.min(1, Math.sqrt(squaredTotal / this.#meterSamples.length)) *
            100,
        ) / 100;
      if (level !== this.#meterLevel) {
        this.#meterLevel = level;
        this.#emit({ level, type: "microphone-level" });
      }
      this.#meterHasSample = true;
      this.#meterFrame = this.#dependencies.requestAnimationFrame(sample);
    };
    this.#meterFrame = this.#dependencies.requestAnimationFrame(sample);
  }

  #syncMicrophoneTrack(): void {
    if (!this.#microphoneTrack) {
      return;
    }
    const enabled =
      this.#microphoneRequested &&
      this.#connected &&
      this.#cancelOutputPromise === null &&
      (this.#interruptionBySpeaking ||
        (this.#authorizedResponseIds.size === 0 &&
          this.#canonicalSpeechQueue.length === 0 &&
          this.#responseCreateEventId === null &&
          this.#speakingResponseId === null));
    if (enabled) this.#dependencies.audioSettings?.actions.stopVoicePreview?.();
    this.#microphoneTrack.enabled = enabled;
    if (enabled) {
      this.#startMeter();
    } else {
      this.#stopMeter();
    }
  }

  #stopMeter(): void {
    if (this.#meterFrame === null) return;
    this.#dependencies.cancelAnimationFrame(this.#meterFrame);
    this.#meterFrame = null;
    this.#meterLevel = 0;
    if (this.#meterHasSample) {
      this.#emit({ level: 0, type: "microphone-level" });
      this.#meterHasSample = false;
    }
  }

  #releaseMeterResources(): void {
    this.#stopMeter();
    this.#analyser = null;
    this.#meterSamples = null;
    const audioContext = this.#audioContext;
    this.#audioContext = null;
    if (audioContext) {
      try {
        void audioContext.close().catch(() => undefined);
      } catch {
        // Input metering cleanup is best-effort.
      }
    }
  }

  #startTranscription(itemId: string): void {
    if (!this.#transcriptionTimings.has(itemId)) {
      this.#transcriptionTimings.set(itemId, {
        requestId:
          this.#dependencies.createRequestId?.() ?? createVoiceRequestId(),
        startedAt: this.#now(),
      });
    }
  }

  #finishTranscription(itemId: string, errorCode?: VoiceErrorCode): void {
    const timing = this.#transcriptionTimings.get(itemId);
    if (!timing) return;
    this.#transcriptionTimings.delete(itemId);
    this.#reportDiagnostic(
      "transcription",
      timing.requestId,
      timing.startedAt,
      errorCode,
    );
  }

  #now(): number {
    return this.#dependencies.now?.() ?? performance.now();
  }

  #reportDiagnostic(
    operation: VoiceOperation,
    requestId: string,
    startedAt: number,
    errorCode?: VoiceErrorCode,
  ): void {
    this.#dependencies.reportDiagnostic?.({
      durationMs: voiceDurationMs(startedAt, this.#now()),
      ...(errorCode === undefined ? {} : { errorCode }),
      operation,
      outcome: voiceDiagnosticOutcome(errorCode),
      requestId,
      stage: "browser",
    });
  }

  #releaseResources(): void {
    this.#dependencies.audioSettings?.detach();
    for (const timing of this.#transcriptionTimings.values()) {
      this.#reportDiagnostic(
        "transcription",
        timing.requestId,
        timing.startedAt,
        "request-aborted",
      );
    }
    for (const timing of [
      ...this.#pendingSpeechRequests.values(),
      ...this.#speechTimings.values(),
    ]) {
      this.#reportDiagnostic(
        "speech",
        timing.requestId,
        timing.startedAt,
        "request-aborted",
      );
    }
    this.#transcriptionTimings.clear();
    this.#acceptedInputItemIds.clear();
    this.#activeResponseIds.clear();
    this.#cancelledCanonicalResponseIds.clear();
    this.#cancelledSpeechRequestIds.clear();
    this.#cancelOutputAwaitingRequestIds.clear();
    this.#cancelOutputAwaitingResponseIds.clear();
    this.#canonicalSpeechQueue.length = 0;
    this.#completedResponseCancelEventIds.clear();
    this.#pendingClientEvents.clear();
    this.#pendingSpeechRequests.clear();
    this.#playbackOverlappingInputItemIds.clear();
    this.#responseSpeechRequestIds.clear();
    this.#seenInputItemIds.clear();
    this.#speechTimings.clear();
    this.#speechRequestIds.clear();
    this.#stoppedInputItemIds.clear();
    this.#terminalCanonicalResponseIds.clear();
    this.#authorizedResponseIds.clear();
    this.#canonicalResponseIds.clear();
    this.#responseCreateEventId = null;
    this.#responseTerminalSequence = 0;
    this.#speakingResponseId = null;
    this.#speakingInputItemId = null;
    this.#microphoneRequested = false;
    this.#waitingForResponseTerminal = false;
    this.#activeEpoch = null;
    this.#connected = false;
    this.#connectedAt = null;
    this.#connectionRequestId = null;
    this.#abortController?.abort();
    this.#abortController = null;
    this.#releaseMeterResources();

    if (this.#dataChannel && this.#messageListener) {
      this.#dataChannel.removeEventListener("message", this.#messageListener);
    }
    if (this.#dataChannel && this.#unexpectedCloseListener) {
      this.#dataChannel.removeEventListener(
        "close",
        this.#unexpectedCloseListener,
      );
      this.#dataChannel.removeEventListener(
        "error",
        this.#unexpectedCloseListener,
      );
    }
    this.#messageListener = null;
    this.#unexpectedCloseListener = null;
    this.#dataChannel?.close();
    this.#dataChannel = null;

    if (this.#peerConnection) {
      this.#peerConnection.onconnectionstatechange = null;
      this.#peerConnection.ontrack = null;
      this.#peerConnection.close();
      this.#peerConnection = null;
    }
    if (this.#remoteAudio) {
      this.#remoteAudio.pause();
      this.#remoteAudio.srcObject = null;
      this.#remoteAudio = null;
    }
    for (const stream of this.#remoteStreams) stopStream(stream);
    this.#remoteStreams.clear();
    if (this.#mediaStream) {
      if (this.#microphoneTrack) this.#microphoneTrack.enabled = false;
      stopStream(this.#mediaStream);
      this.#mediaStream = null;
    }
    this.#microphoneTrack = null;
    this.#finishOutputCancellation(true);
  }

  #waitForDataChannelOpen(
    dataChannel: RTCDataChannel,
    signal: AbortSignal,
    requestId: string,
  ): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (dataChannel.readyState === "open") return Promise.resolve();
    if (
      dataChannel.readyState === "closing" ||
      dataChannel.readyState === "closed"
    ) {
      return Promise.reject(new VoiceError("connection", "network", requestId));
    }
    return new Promise((resolve, reject) => {
      const handleResult = (event: Event) => {
        dataChannel.removeEventListener("open", handleResult);
        dataChannel.removeEventListener("error", handleResult);
        dataChannel.removeEventListener("close", handleResult);
        signal.removeEventListener("abort", handleResult);
        if (event.type === "open") resolve();
        else if (event.type === "abort") {
          reject(new DOMException("Connection aborted", "AbortError"));
        } else reject(new VoiceError("connection", "network", requestId));
      };
      dataChannel.addEventListener("open", handleResult);
      dataChannel.addEventListener("error", handleResult);
      dataChannel.addEventListener("close", handleResult);
      signal.addEventListener("abort", handleResult, { once: true });
    });
  }
}
