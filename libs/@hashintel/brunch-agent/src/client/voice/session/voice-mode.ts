import type {
  PetrinautAiComposerControlContext,
  PetrinautAiComposerSubmitTextResult,
  PetrinautAiInputMode,
} from "../../hosts/petrinaut/composer-control";
import type {
  PetrinautAiVoiceSessionState,
  VoiceAudioSettingsActions,
} from "./voice-session-state";
import type { EditorSelection } from "@hashintel/brunch-agent";
import type { SelectionItem } from "@hashintel/petrinaut-core/selection";

/**
 * Complete lifecycle controls retained for existing host-owned Voice modes.
 */
export type PetrinautAiVoiceModeControls = {
  audioSettings?: VoiceAudioSettingsActions;
  /**
   * Invalidates the active Voice generation synchronously, then finishes
   * disconnecting its provider resources.
   */
  end: () => Promise<void>;
  /** Pauses microphone capture and active Voice output synchronously. */
  pause: () => void;
  /** Re-establishes a session that dropped, keeping the conversation. */
  reconnect: () => void;
  /** Resumes microphone capture after `pause`. */
  resume: () => void;
  /** Replays the exact retained canonical assistant response when available. */
  readFullResponse?: () => void;
  /** Replays only the exact question selected by the host's canonical marker. */
  repeatQuestion?: () => void;
  /**
   * Stops or restarts microphone capture while the session keeps running, so
   * the assistant carries on speaking. Unlike `pause`, which suspends the
   * whole session when Petrinaut closes the panel.
   */
  setMicrophoneMuted: (muted: boolean) => void;
  /** Allows speech to interrupt assistant playback without clearing input. */
  setInterruptionBySpeaking?: (enabled: boolean) => void;
  /** Mutes assistant audio without changing its retained volume. */
  setSpeakerMuted?: (muted: boolean) => void;
  /** Sets normalized 0–1 assistant audio volume without changing mute state. */
  setSpeakerVolume?: (volume: number) => void;
  /** Cancels Voice output and hands the live microphone turn to the user. */
  takeTurn?: () => Promise<void> | void;
};

/**
 * Lifecycle controls registered by a session with provider-specific capabilities.
 */
export type PetrinautAiVoiceModeSessionControls = Omit<
  PetrinautAiVoiceModeControls,
  "reconnect" | "resume" | "setMicrophoneMuted"
> &
  Partial<
    Pick<
      PetrinautAiVoiceModeControls,
      "reconnect" | "resume" | "setMicrophoneMuted"
    >
  > & {
    /** Retries browser-blocked session audio from a user gesture. */
    retryPlayback?: () => void;
  };

/**
 * Stable controls and conversation state supplied to a host-owned Voice mode.
 */
export type PetrinautAiVoiceModeContext = PetrinautAiComposerControlContext & {
  /** True when Petrinaut can retain one next voice turn while chat settles. */
  canAcceptVoiceInput: boolean;
  inputMode: PetrinautAiInputMode;
  isAiAssistantOpen: boolean;
  /** Reads the editor's selection now; call it when the person finishes speaking. */
  readSelection: () => EditorSelection;
  /**
   * Registers the controls Petrinaut uses to coordinate panel closure and
   * typed-message handoff with the host-owned Voice lifecycle.
   */
  registerVoiceModeControls: (
    controls: PetrinautAiVoiceModeControls,
  ) => () => void;
  /**
   * Registers a Voice session whose provider supports only a subset of the
   * complete lifecycle controls.
   */
  registerVoiceModeSessionControls?: (
    controls: PetrinautAiVoiceModeSessionControls,
  ) => () => void;
  /** Reports the current Voice session to the host, or `null` when it ends. */
  reportVoiceSessionState: (state: PetrinautAiVoiceSessionState | null) => void;
  setInputMode: (mode: PetrinautAiInputMode) => void;
  /** Tell Petrinaut to protect an active voice session from accidental clearing. */
  setVoiceActive: (active: boolean) => void;
  /**
   * Accept one finalized voice turn immediately. If generic chat is still busy,
   * Petrinaut retains it and submits it through the canonical composer path
   * as soon as that path is ready.
   */
  submitVoiceInput: (
    params: Omit<
      Parameters<PetrinautAiComposerControlContext["submitText"]>[0],
      "source" | "selection"
    > & {
      /**
       * The editor's selection as the person finished speaking; empty when
       * nothing was selected. A queued turn keeps it until it is sent.
       */
      readonly selection: readonly SelectionItem[];
      /**
       * Withdraws a retained turn that has not been submitted yet, for example
       * when the Voice session ends while chat is still busy. A turn already
       * handed to the composer is not cancelled.
       */
      readonly signal?: AbortSignal;
    },
  ) => Promise<PetrinautAiComposerSubmitTextResult>;
};
