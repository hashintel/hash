import type { VoiceTurnSnapshot } from "./voice-turn-controller";

/**
 * Session connectivity or, when known, which side holds the turn.
 */
export type PetrinautAiVoiceSessionPhase =
  | "connected"
  | "connecting"
  | "error"
  | "listening"
  | "muted"
  | "paused"
  | "speaking"
  | "thinking";

/** Host-provided audio preferences and browser device availability. */
export type VoiceAudioSettingsState = {
  voice: string;
  activeVoice: string;
  voices: readonly { value: string; text: string }[];
  voiceSaveError?: string | null;
  voicePreview?: "loading" | "playing" | null;
  voicePreviewError?: string | null;
  /** Host safety gate; null means a muted, idle session can preview. */
  voicePreviewUnavailable?: string | null;
  /** Omitted when the provider does not support numeric speed. */
  speed?: number;
  devices: {
    microphones: readonly { value: string; text: string }[];
    speakers: readonly { value: string; text: string }[];
    microphoneId: string;
    speakerId: string;
    canSelectSpeaker: boolean;
    canRequestSpeaker: boolean;
    busy: boolean;
    message: string | null;
  };
};

export type VoiceAudioSettingsActions = {
  setVoice: (voice: string) => void;
  stopVoicePreview?: () => void;
  setSpeed?: (speed: number) => void;
  refreshDevices: () => void;
  setMicrophoneDevice: (deviceId: string) => void;
  setSpeakerDevice: (deviceId: string) => void;
  requestSpeaker: () => void;
};

/**
 * Live state of a host-owned Voice session.
 *
 * Report this snapshot to the host callback from an effect: the microphone
 * level can change at sampling rate.
 */
export type PetrinautAiVoiceSessionState = {
  audioSettings?: VoiceAudioSettingsState;
  /** Whether the current canonical assistant response is safe to replay. */
  canReadFullResponse?: boolean;
  /** Whether the final segment of the canonical response is safe to repeat. */
  canRepeatQuestion?: boolean;
  /** Whether browser-blocked session audio can be retried by the user. */
  canRetryPlayback?: boolean;
  /** Whether the user can cancel Voice output and start their turn. */
  canTakeTurn?: boolean;
  /** Whether speaking can interrupt assistant audio. */
  interruptionBySpeaking?: boolean;
  errorMessage: string | null;
  /** Whether microphone capture is muted independently of whose turn it is. */
  microphoneMuted: boolean;
  /** Normalized 0–1 input level driving the listening indicator. */
  microphoneLevel: number;
  /** Temporary operational status shown in place of the current phase. */
  notice?: string | null;
  phase: PetrinautAiVoiceSessionPhase;
  /** Whether assistant audio is muted independently of its retained volume. */
  speakerMuted?: boolean;
  /** Normalized 0–1 assistant audio volume. */
  speakerVolume?: number;
  /** Recoverable issue retained behind the Voice warning indicator. */
  warningMessage?: string | null;
};

type RecoveryErrorFamily = "connection" | "microphone" | "voice";

const recoveryErrorFamily = (
  errorCode: VoiceTurnSnapshot["errorCode"],
): RecoveryErrorFamily => {
  switch (errorCode) {
    case "microphone-permission":
    case "microphone-device":
      return "microphone";
    case "network":
    case "timeout":
    case "request-aborted":
      return "connection";
    default:
      return "voice";
  }
};

const errorHeadline = (errorCode: VoiceTurnSnapshot["errorCode"]): string => {
  switch (recoveryErrorFamily(errorCode)) {
    case "connection":
      return "Connection interrupted";
    case "microphone":
      return "Microphone unavailable";
    case "voice":
      return "Voice interrupted";
  }
};

/**
 * Petrinaut shows this in a toast, so the diagnostic identifiers that used to
 * sit behind a "Technical details" disclosure are folded into one sentence.
 */
const errorMessageOf = (snapshot: VoiceTurnSnapshot): string => {
  const headline = errorHeadline(snapshot.errorCode);
  const detail = snapshot.errorMessage
    ? `${headline}. ${snapshot.errorMessage}`
    : headline;
  const references = [snapshot.errorCode, snapshot.errorRequestId].filter(
    (reference): reference is string =>
      typeof reference === "string" && reference.length > 0,
  );

  return references.length === 0
    ? detail
    : `${detail} (${references.join(" · ")})`;
};

const phaseOf = (
  snapshot: VoiceTurnSnapshot,
): PetrinautAiVoiceSessionState["phase"] => {
  if (snapshot.connection === "connecting") {
    return "connecting";
  }
  if (snapshot.connection === "error") {
    return "error";
  }
  if (snapshot.input === "paused") {
    return "paused";
  }
  if (snapshot.output === "speaking") {
    return "speaking";
  }
  if (
    snapshot.output === "cancelling" ||
    snapshot.output === "waiting-for-tool" ||
    snapshot.input === "submitting"
  ) {
    return "thinking";
  }
  // Muting only replaces the user's own turn. While the assistant speaks or
  // works, what it is doing is the more useful thing to report.
  if (!snapshot.microphoneEnabled) {
    return "muted";
  }

  return "listening";
};

/**
 * Maps a provider snapshot to the state reported to the host callback.
 * Returns `null` when no session is running.
 */
export const toVoiceSessionState = ({
  snapshot,
}: {
  readonly snapshot: VoiceTurnSnapshot;
}): PetrinautAiVoiceSessionState | null => {
  if (snapshot.connection === "idle") {
    return null;
  }

  return {
    canReadFullResponse: snapshot.canReadFullResponse,
    canRepeatQuestion: snapshot.canRepeatQuestion,
    canTakeTurn: snapshot.canTakeTurn,
    interruptionBySpeaking: snapshot.interruptionBySpeaking,
    errorMessage:
      snapshot.connection === "error" ? errorMessageOf(snapshot) : null,
    microphoneMuted:
      snapshot.connection === "connected" &&
      snapshot.input !== "paused" &&
      !snapshot.microphoneEnabled,
    microphoneLevel: snapshot.microphoneLevel,
    notice:
      snapshot.inputNotice === "answer-pending"
        ? "Answer captured. Working on it."
        : snapshot.inputNotice === "answer-already-pending"
          ? "Still sending your last answer. Try again in a moment."
          : snapshot.inputNotice === "not-heard"
            ? "We didn't catch that. Try again."
            : snapshot.inputNotice === "too-long"
              ? "That answer is too long. Try a shorter one."
              : null,
    phase: phaseOf(snapshot),
    speakerMuted: snapshot.speakerMuted,
    speakerVolume: snapshot.speakerVolume,
  };
};
