import type { HostToolResultMetadata } from "../../petrinaut/browser-metadata";
import type { BrunchMutationApprovalCoordinator } from "../tools/brunch-mutation-approval";
import type {
  PetrinautAiComposerControl,
  PetrinautAiInputMode,
  PetrinautAiVoiceMode,
} from "./ai-assistant-composer-control";
import type {
  PetrinautAiMessage,
  PetrinautAiTransport,
} from "./ai-assistant-panel";
import type { PetrinautAiMutationExecutor } from "./ai-assistant-panel/types";
import type { PetrinautAiAutomaticTool } from "./ai-automatic-tool";
import type { PetrinautAiInteractiveTool } from "./ai-interactive-tool";
import type { RequestDraftReadings } from "./composer/draft-readings";
import type { EntityLookup } from "./composer/rich-text-field";
import type { PromptChip } from "./prompt-chips";
import type { PetrinautDocHandle } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

/** Sends each request and streams the reply. */
export type PetrinautAiChatTransport = PetrinautAiTransport;

/** What a durable Stop request reports. */
export type PetrinautAiStopResult = "already-settled" | "stop-requested";

/** A tool call's lifecycle, as its card shows it. */
export type PetrinautAiToolPresentationState = "pending" | "success" | "error";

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

/** A tool card's tone. */
export type PetrinautAiToolPresentationTone =
  | "danger"
  | "info"
  | "neutral"
  | "pending"
  | "success";

/** What a tool presentation resolver reads. */
export type PetrinautAiToolPresentationContext = {
  toolName: string;
  state: PetrinautAiToolPresentationState;
  input: unknown;
  output: unknown;
  error: string | undefined;
};

/** How a host presents one tool card. */
export type PetrinautAiToolPresentation = {
  title: string;
  detail?: string;
  tone?: PetrinautAiToolPresentationTone;
  items?: readonly string[];
};

/** Resolves a host tool card from its call. */
export type PetrinautAiToolPresentationResolver = (
  context: PetrinautAiToolPresentationContext,
) => PetrinautAiToolPresentation | undefined;

/** Brunch's chat configuration: its transport, tools, conversation and host-owned controls. */
export type PetrinautAiAssistant = {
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
  /** Optional host-owned identity; `useChat` generates one when omitted. */
  conversationId?: string;
  /**
   * Optional synchronous boundary around canonical mutations. Hosts can inspect
   * their bound document before/after `execute()` or refuse without executing.
   * The panel still owns output insertion, continuation, and cancellation.
   * Not called for read-only refusals, schema failures, title changes or
   * commands. The read-only check runs first, through Brunch's temporary
   * editor adapter (FE-2048). `execute()` runs the plugin's edit, which checks
   * again: an edit refused after that check, such as when the editor turned
   * read-only meanwhile, returns `applied: false` with the refusal and leaves
   * the document unchanged.
   */
  executeMutation?: PetrinautAiMutationExecutor;
  /**
   * Host-run tool calls whose results the host returns itself while the
   * response is still streaming.
   */
  inBandBrowserTools?: {
    has: (toolName: string) => boolean;
    /**
     * Run one call at its turn in same-document order. The host decides
     * whether it may start, calls `execute` at most once with the input to
     * run, and reports the resolved output, with the metadata fields the tool
     * handed its result, or the failure itself. `signal`
     * aborts on Stop. Later calls wait until this promise settles, except
     * behind an experiment, which yields once it has captured its source.
     */
    run: (
      call: {
        toolCallId: string;
        toolName: string;
        input: unknown;
        signal: AbortSignal;
      },
      execute: (input: unknown) => Promise<{
        readonly output: unknown;
        readonly metadata?: HostToolResultMetadata;
      }>,
    ) => Promise<void>;
  };
  /** Host-owned dynamic tools executed automatically against the mounted editor. */
  automaticTools?: readonly PetrinautAiAutomaticTool[];
  /**
   * The document handle the host bound this conversation to, which automatic
   * tools receive as `handle`. The plugin API does not expose the editor's
   * handle, so a host with automatic tools must supply it; without it they fail.
   */
  documentHandle?: PetrinautDocHandle;
  /** Host-owned dynamic tools that render inline in the AI conversation. */
  interactiveTools?: readonly PetrinautAiInteractiveTool[];
  /** The host's approval gate for in-band browser calls. */
  toolApprovals?: PetrinautAiToolApprovals;
  /** The host's history observation is reconnecting or in error, with history kept: `messages` is the last record it had. */
  messagesOutOfDate?: boolean;
  messages?: PetrinautAiMessage[];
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
  /**
   * Opt into following host history while locally idle. The predicate must
   * describe the exact snapshot supplied in `messages`, including settlement
   * of every local admission; message IDs alone cannot prove catch-up.
   * Observed tools are display-only, including after reload. Only tools from
   * this panel's own response stream may execute in this mode.
   * Omitted: messages retain their initial-hydration/recovery behavior.
   */
  followMessages?: { canReplace: () => boolean };
  onClearMessages?: () => void;
  onMessages?: (messages: PetrinautAiMessage[]) => void;
  /**
   * Requests a host-owned durable stop. When omitted, Stop only cancels the
   * panel's local response stream.
   */
  requestStop?: () => Promise<PetrinautAiStopResult>;
  /**
   * The host's entities for the composer's `#`: what follows `#`, answered
   * with matching entities by full id and readable label. Omitted: `#` is
   * plain text. Keep its identity while the signed-in scope stays the same,
   * and replace it when that scope changes.
   */
  lookupEntities?: EntityLookup;
  /**
   * Readings of the composer's draft once the person pauses typing, marked on
   * its ambiguous words. Omitted: no words are marked. Keep its identity
   * while the signed-in scope stays the same, and replace it when that scope
   * changes.
   */
  requestDraftReadings?: RequestDraftReadings;
  /** Render a host-owned control inside the assistant composer. */
  renderComposerControl?: PetrinautAiComposerControl;
  /** Render host-owned status above the text composer or Voice dock. */
  renderComposerStatus?: PetrinautAiComposerControl;
  /** Render one persistent, provider-neutral Voice mode. */
  renderVoiceMode?: PetrinautAiVoiceMode;
  transport: PetrinautAiTransport;
};
