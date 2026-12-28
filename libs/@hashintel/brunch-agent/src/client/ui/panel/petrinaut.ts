import type { PageSession } from "../../flue/open-session";
import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  PetrinautAiComposerControlContext,
  PetrinautAiInputMode,
} from "../../hosts/petrinaut/composer-control";
import type { ThreadSource } from "../../thread/view";
import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import type { PetrinautAiInteractiveTool } from "../../tools/ai-interactive-tool";
import type { BrunchMutationApprovalCoordinator } from "../cards/brunch-mutation-approval";
import type { PetrinautAiToolPresentationResolver } from "../cards/brunch-tool-presentation";
import type { EntityLookup } from "../chat/composer/rich-text-field";
import type { PromptChip } from "../chat/prompt-chips";
import type { PetrinautAiVoiceMode } from "../voice/brunch-voice-mode";
import type { EditorBrowserCalls } from "./editor-browser-calls";
import type { ReactNode } from "react";

export type { EntityLookup } from "../chat/composer/rich-text-field";

/**
 * A read view of the host's tool approval gate: the calls waiting for a
 * decision, where a call stands, whether the person refused it, and answering.
 */
export type PetrinautAiToolApprovals = Pick<
  BrunchMutationApprovalCoordinator,
  | "subscribe"
  | "getPendingSnapshot"
  | "approvalState"
  | "refusedByPerson"
  | "resolve"
>;

/** The composer's draft, as the session reads and restores it. */
export type BrunchComposerHandle = {
  readonly getText: () => string;
  readonly setText: (text: string) => void;
};

/**
 * One page session as Brunch's chat reaches it: the thread it shows and
 * sends through, the calls only this page may run, the experiments its
 * editor runs, and where a refused send's text goes back.
 */
export type BrunchPanelSession = {
  readonly source: ThreadSource;
  readonly ownCalls: PageSession["ownCalls"];
  readonly experiments: EditorBrowserCalls["experiments"];
  /** The session's own host turns' sender; see `PageSession.send`. */
  readonly send: PageSession["send"];
  /** Gives the session the composer's draft; returns the call that takes it back. */
  readonly registerComposer: (composer: BrunchComposerHandle) => () => void;
};

/** Brunch's panel configuration: its session, tools, conversation and host-owned controls. */
export type BrunchPanelConfig = {
  /** Host-owned suggestions for an empty net before the conversation. None by default. */
  starterChips?: PromptChip[];
  /** Optional host controls alongside the assistant header. */
  headerActions?: ReactNode;
  /** Restrict header actions to this input mode. Omitted: both modes. */
  actionsInputMode?: PetrinautAiInputMode;
  /**
   * Host-owned content beside the AI transcript in the panel's tab bar.
   * Switching tabs keeps both bodies mounted and the composer/Voice controls
   * available. Omitted: only the transcript is shown.
   */
  additionalTab?: {
    label: string;
    content: ReactNode;
    /**
     * Opaque, stable identities for host activity represented by this tab.
     * `undefined` means history is not ready; the first defined collection is
     * baseline hydration and does not attract attention.
     */
    activityIdentities?: readonly (number | string)[];
    /** IDs of the Ledger records this tab can show, which link to it from replies. */
    recordAddresses?: ReadonlySet<string>;
  };
  /** Label for the transcript tab/header. Defaults to "AI". */
  primaryLabel?: string;
  /** Status shown while a turn is submitted or streaming. */
  workingLabel?: string;
  /**
   * Highlight code blocks in replies. Off unless `true`: the highlighter is
   * then never loaded and code draws as plain text.
   */
  highlightCode?: boolean;
  /** Resolve host tool cards from their identity, lifecycle and payload. */
  resolveToolPresentation?: PetrinautAiToolPresentationResolver;
  /** Whether the panel may clear this conversation. Defaults to true. */
  canClearMessages?: boolean;
  /** Optional host-owned conversation identity; changing it remounts the panel's conversation state. */
  conversationId?: string;
  /** Host-owned dynamic tools executed automatically against the mounted editor. */
  automaticTools?: readonly PetrinautAiAutomaticTool[];
  /** Host-owned dynamic tools that render inline in the AI conversation. */
  interactiveTools?: readonly PetrinautAiInteractiveTool[];
  /**
   * Pure presentation projection, for example host-owned voice captions.
   * Never changes transport input, tool execution, persisted history, or the
   * messages supplied to composer and Voice controls. Do not mutate the input.
   * A browser tool's output may be the server's envelope around it: read the
   * tool's own output with `browserToolOutput`, or the envelope, when there is
   * one, with `browserToolEnvelopeOf`.
   */
  mapMessagesForDisplay?: (
    messages: PetrinautAiMessage[],
  ) => PetrinautAiMessage[];
  /**
   * Render display-only system-note content; return undefined for the default
   * note.
   */
  renderSystemMessage?: (message: PetrinautAiMessage) => ReactNode;
  onClearMessages?: () => void;
  /**
   * The host's entities for the composer's `#`: what follows `#`, answered
   * with matching entities by full id and readable label. Omitted: `#` is
   * plain text. Keep its identity while the signed-in scope stays the same,
   * and replace it when that scope changes.
   */
  lookupEntities?: EntityLookup;
  /** Render a host-owned control inside the assistant composer. */
  renderComposerControl?: PetrinautAiComposerControl;
  /** Render host-owned status above the text composer or Voice dock. */
  renderComposerStatus?: PetrinautAiComposerControl;
  /** Render one persistent, provider-neutral Voice mode. */
  renderVoiceMode?: PetrinautAiVoiceMode;
  /** The conversation's page session, which the chat shows and sends through. */
  session: BrunchPanelSession;
};

/**
 * Render callback for a host-owned control inside the assistant composer.
 */
type PetrinautAiComposerControl = (
  context: PetrinautAiComposerControlContext,
) => ReactNode;
