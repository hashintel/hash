import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { latestLedgerTurnId } from "@hashintel/brunch-agent";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import { createBrunchFlueAdapter } from "../client/brunch-flue-adapter";
import {
  brunchLiveToolStream,
  createBrunchFlueClient,
  type BrunchConnection,
} from "../client/brunch-flue-client";
import {
  BrunchPanelConversationTracker,
  createBrunchPanelTransport,
  createBrunchSuccessorPanelTransport,
  type BrunchPanelAdmission,
} from "../client/brunch-panel-transport";
import { brunchSubmittedUserMessage } from "../client/brunch-panel-transport/submitted-user-message";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../client/conversation/brunch-conversation-id";
import {
  requestFlueStop,
  requestFlueStopIfStillWanted,
} from "../client/request-flue-stop";
import {
  requestSuccessorStop,
  requestSuccessorStopIfStillWanted,
} from "../client/successor/request-successor-stop";
import {
  createSuccessorBrowserCalls,
  readSuccessorBrowserCalls,
} from "../client/successor/successor-browser-calls";
import { SuccessorReconnectBusy } from "../client/successor/successor-chat-transport";
import {
  brunchPetrinautClientToolNames,
  canonicalPetrinautClientToolNames,
} from "../client/tools/brunch-client-tools";
import { createInBandBrowserCalls } from "../client/tools/in-band-browser-call";
import { browserConversationPointer } from "./conversation/browser-conversation-pointer";
import { useFlueChatHistory } from "./conversation/use-flue-chat-history";
import {
  useProcessAgentBinding,
  type FixtureProcessAgentConfiguration,
  type ProcessAgentBinding,
} from "./conversation/use-process-agent-binding";
import { useSuccessorChatHistory } from "./conversation/use-successor-chat-history";
import { WithBrunchEditorApi } from "./editor-api-plugin";
import {
  countInterviewReplies,
  isInterviewClosing,
} from "./interview-budget/brunch-interview-budget";
import {
  InterviewBudgetControl,
  InterviewBudgetNote,
  InterviewBudgetPill,
} from "./interview-budget/interview-budget-control";
import {
  createInterviewBudgetLevelChange,
  recordInterviewBudgetLevelChange,
  withInterviewBudgetLevelChanges,
  type InterviewBudgetLevelChange,
} from "./interview-budget/interview-budget-level-changes";
import { showLedgerComments } from "./ledger/brunch-ledger-comment-messages";
import { BrunchLedgerCommentsBar } from "./ledger/brunch-ledger-comments-bar";
import { foldBrunchLedgerHistory } from "./ledger/brunch-ledger-history";
import { BrunchLedgerTab } from "./ledger/brunch-ledger-tab";
import {
  createBrunchDraftExperimentInteractiveTool,
  resolveDraftAuthorityFromHistory,
} from "./tools/brunch-draft-experiment-interactive-tool";
import { BrunchExperimentFollowUp } from "./tools/brunch-experiment-follow-up";
import {
  type BrunchHostSave,
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
  useBrunchMutationApprovalTools,
} from "./tools/brunch-mutation-approval";
import {
  createCanonicalPetrinautHostTools,
  issuedCanonicalCallsFromBrowserCalls,
  issuedCanonicalCallsFromHistory,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
  type CanonicalPetrinautHostToolsInput,
  type CanonicalPetrinautReplay,
} from "./tools/brunch-petrinaut-tools";
import {
  resolveBrunchToolPresentation,
  withCallsOpenInOtherTabs,
} from "./tools/brunch-tool-presentation";
import { createHashPetrinautSaveTool } from "./tools/hash-petrinaut-save";
import { useHandEditReports } from "./use-brunch-assistant/use-hand-edit-reports";
import { useImmutableReplayBaseline } from "./use-brunch-assistant/use-immutable-replay-baseline";
import { useStopTurnOnLeave } from "./use-brunch-assistant/use-stop-turn-on-leave";
import { getBrunchVoiceMode } from "./voice/brunch-voice-mode";
import { useVoiceMediationHistory } from "./voice/history/use-voice-mediation-history";
import {
  loadOpenAIVoiceConfig,
  type OpenAIVoiceConfig,
} from "./voice/session/voice-interview-control";
import { useConversationWords } from "./words/conversation-words";
import { WordsHeaderAction } from "./words/words-configurer";

import type { SuccessorConversation } from "../client/successor/successor-endpoints";
import type { VoiceWord } from "../shared/voice-words";
import type { PetrinautAiComposerControlContext } from "./chat/ai-assistant-composer-control";
import type { PetrinautAiMessage } from "./chat/ai-assistant-panel";
import type { PetrinautAiAutomaticTool } from "./chat/ai-automatic-tool";
import type {
  PetrinautAiAssistant,
  PetrinautAiChatTransport,
} from "./chat/petrinaut";
import type {
  InterviewBudgetLevel,
  SdcpnInitialData,
  VersionLoad,
} from "@hashintel/brunch-agent";

export type { VersionLoad } from "@hashintel/brunch-agent";
export type {
  BrunchDocumentSaveState,
  BrunchHostSave,
  ReadBrunchDocumentSaveState,
} from "./tools/brunch-mutation-approval";

const subscribeToNothing = () => () => {};
const readNothing = () => undefined;

const createConversationTrackerFor = (
  _conversationId: string | null,
): BrunchPanelConversationTracker => new BrunchPanelConversationTracker();

/**
 * The server a Brunch conversation runs on: Flue's agent, or the durable
 * agents server.
 */
export type BrunchBackend =
  | { readonly kind: "flue" }
  | {
      readonly kind: "successor";
      /**
       * The conversation's web: the process's web, or a draft's `draftWeb`,
       * never the active workspace.
       */
      readonly web: string;
    };

const useProcessAgentSession = (
  input: BrunchConnection & {
    readonly binding: ProcessAgentBinding | null;
    readonly brunchSelected: boolean;
    /** The durable agents server's web, or `undefined` on Flue. */
    readonly successorWeb: string | undefined;
  },
) => {
  const { binding, successorWeb } = input;
  return useMemo(() => {
    const conversationTracker = createConversationTrackerFor(
      binding?.conversationId ?? null,
    );
    const bound = input.brunchSelected && binding !== null;
    const successorConversation: SuccessorConversation | null =
      bound && successorWeb !== undefined
        ? {
            endpoint: input.chatEndpoint,
            actorKey: input.actorKey,
            conversationId: binding.conversationId,
            web: successorWeb,
            ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
          }
        : null;
    const flueClientPromise =
      bound && successorWeb === undefined
        ? createBrunchFlueClient(
            {
              actorKey: input.actorKey,
              legacyActorHeader: input.legacyActorHeader,
              chatEndpoint: input.chatEndpoint,
              fetch: input.fetch,
            },
            binding.conversationId,
          )
        : null;
    return { conversationTracker, flueClientPromise, successorConversation };
  }, [
    binding,
    input.brunchSelected,
    successorWeb,
    input.actorKey,
    input.legacyActorHeader,
    input.chatEndpoint,
    input.fetch,
  ]);
};

/** The open document as Brunch's browser tools reach it. */
export type BrunchEditorDocument = Pick<
  CanonicalPetrinautHostToolsInput,
  "handle" | "readTitle"
>;

/** The document open in the editor. */
export interface BrunchOpenDocument {
  /** Its stored id, which Brunch binds the conversation to. */
  readonly documentId: string;
  /** Its live handle and title, or `null` while it loads. */
  readonly editor: BrunchEditorDocument | null;
}

/**
 * Where a host keeps which conversation the open document uses. A host that
 * passes none leaves it in this browser's storage.
 */
export interface BrunchConversationPointer {
  /**
   * The conversation stored for the open document: `undefined` while the host
   * reads it, `null` when it stores none and the document's first conversation
   * applies. Brunch binds no conversation until it is read.
   */
  readonly conversationId: string | null | undefined;
  /**
   * The user sent a message in this conversation. Called for every message,
   * so a host that records a conversation when it starts ignores the repeats.
   */
  readonly start: (conversationId: string) => void;
  /**
   * The user cleared the chat: this conversation is bound in place of the
   * one before it. What becomes of the earlier one is the host's to decide.
   */
  readonly replace: (conversationId: string) => void;
}

/** Brunch's Voice choices, as the host stores them. */
export interface BrunchVoicePreferences {
  /** The host's Voice preference is loaded and on. */
  readonly enabled: boolean;
  /** Use Realtime rather than Live for the next Voice session. */
  readonly realtime: boolean;
}

/** Brunch's Interview length choices, as the host stores them. */
export interface BrunchInterviewBudgetPreferences {
  /** The host's Interview length experiment is loaded and on. */
  readonly enabled: boolean;
  /** The saved level, sent only while the experiment is on. */
  readonly level: InterviewBudgetLevel;
  readonly setLevel: (level: InterviewBudgetLevel) => void;
}

/** Brunch's Custom words choice, as the host stores it. */
export interface BrunchWordsPreferences {
  /** The host's Custom words experiment is loaded and on. */
  readonly enabled: boolean;
}

export interface BrunchAssistant {
  /**
   * Brunch's assistant configuration for `BrunchAssistantContext`, or `null`
   * while Brunch is not selected or no document is bound.
   */
  readonly assistant: PetrinautAiAssistant | null;
  /**
   * Whether the server offers Voice: `undefined` while checking, `null` when it
   * does not or Brunch is not selected.
   */
  readonly openAIVoiceConfig: OpenAIVoiceConfig | null | undefined;
  /** The server the conversation runs on. */
  readonly backend: BrunchBackend["kind"];
}

/**
 * Brunch as the editor's assistant: binds the open document to its
 * conversation, on Flue or the durable agents server, and assembles the chat, the Ledger tab, Brunch's browser tools
 * and Voice. Pass a stable connection `fetch` (module-level or memoized): a
 * new identity recreates the conversation's client and tracker.
 */
export const useBrunchAssistant = ({
  actorKey,
  legacyActorHeader,
  chatEndpoint,
  fetch: hostFetch,
  selected,
  openDocument,
  conversationPointer,
  voice,
  interviewBudget,
  words,
  hostTools,
  hostSave,
  versionLoad,
  starterChips,
  backend,
}: BrunchConnection & {
  /**
   * The editor shows Brunch's assistant. Brunch reads no history, checks no
   * Voice and opens no connection otherwise.
   */
  readonly selected: boolean;
  /** The open document, or `null` while none is open. */
  readonly openDocument: BrunchOpenDocument | null;
  /**
   * The host's own record of the open document's conversation, for a host
   * that stores it with the document. It must describe the document open
   * now: `undefined` until that document's record is read. Pass a stable
   * object. A host that passes none gets `browserConversationPointer`.
   */
  readonly conversationPointer?: BrunchConversationPointer;
  readonly voice: BrunchVoicePreferences;
  readonly interviewBudget: BrunchInterviewBudgetPreferences;
  readonly words: BrunchWordsPreferences;
  /**
   * Tools the host runs itself when its agent calls them, such as HASH's
   * entity read, offered beside Brunch's own while a document is bound. Each
   * name must be one the server issues to the browser. Pass a stable list.
   */
  readonly hostTools?: readonly PetrinautAiAutomaticTool[];
  /** Host-owned empty-net suggestions; omitted by default. Pass a stable list. */
  readonly starterChips?: PetrinautAiAssistant["starterChips"];
  /**
   * The host's own Save, for a host whose agent saves: Brunch offers the
   * agent's save from it, its refusals settle a save before its card, and the
   * card shows its title and last saved time. Pass a stable object.
   */
  readonly hostSave?: BrunchHostSave;
  /**
   * The host's latest load of another saved version of the open net, while
   * the net open builds on it. Each message carries it, so Brunch tells its
   * agent once, and the Ledger marks reflections on elements the net lacks.
   */
  readonly versionLoad?: VersionLoad;
  /**
   * The server the conversation runs on; Flue when omitted. On the durable
   * agents server, `chatEndpoint` names its base, and the panel opens on
   * the conversation's history from it, resuming a running turn.
   */
  readonly backend?: BrunchBackend;
}): BrunchAssistant => {
  const successorWeb = backend?.kind === "successor" ? backend.web : undefined;
  const currentNetId = openDocument?.documentId ?? null;
  const editor = openDocument?.editor ?? null;
  const interviewBudgetEnabled = interviewBudget.enabled;
  const interviewBudgetLevel = interviewBudgetEnabled
    ? interviewBudget.level
    : "off";
  const setInterviewBudgetLevel = interviewBudget.setLevel;
  // Level-change notes live only in this mounted session.
  const [interviewBudgetLevelChanges, setInterviewBudgetLevelChanges] =
    useState<InterviewBudgetLevelChange[]>([]);

  const [openAIVoiceConfig, setOpenAIVoiceConfig] = useState<
    OpenAIVoiceConfig | null | undefined
  >(undefined);
  // A newly selected Brunch checks Voice afresh; until then it reads as checking.
  const [voiceCheckSelected, setVoiceCheckSelected] = useState(selected);
  if (selected !== voiceCheckSelected) {
    setVoiceCheckSelected(selected);
    setOpenAIVoiceConfig(undefined);
  }
  useEffect(() => {
    if (!selected) {
      return;
    }

    const abortController = new AbortController();
    void loadOpenAIVoiceConfig(
      globalThis.fetch.bind(globalThis),
      abortController.signal,
    ).then((config) => {
      if (!abortController.signal.aborted) {
        setOpenAIVoiceConfig(config);
      }
    });

    return () => abortController.abort();
  }, [selected]);

  const [freshConversationIds, setFreshConversationIds] = useState<
    Record<string, string>
  >({});
  /** Where the open document's conversation is kept: the host's, or this browser's storage. */
  const pointer = useMemo(
    () =>
      conversationPointer ??
      (currentNetId === null ? null : browserConversationPointer(currentNetId)),
    [conversationPointer, currentNetId],
  );
  const baseConstructionConversationId = useMemo(() => {
    if (!selected || currentNetId === null || pointer === null)
      return undefined;
    const freshId = freshConversationIds[currentNetId];
    if (freshId !== undefined) return freshId;
    const storedId = pointer.conversationId;
    return storedId === undefined
      ? undefined
      : (storedId ?? ordinaryConstructionConversationIdFrom(currentNetId));
  }, [selected, currentNetId, freshConversationIds, pointer]);
  // No conversation is bound while the host still reads which one applies:
  // binding the document's first conversation meanwhile would show, and could
  // write to, a conversation the user has cleared.
  const awaitingHostConversation =
    selected &&
    currentNetId !== null &&
    baseConstructionConversationId === undefined;
  const fixtureProcessAgentConfiguration = useMemo<
    FixtureProcessAgentConfiguration | undefined
  >(
    () =>
      baseConstructionConversationId === undefined
        ? undefined
        : { conversationId: baseConstructionConversationId },
    [baseConstructionConversationId],
  );
  const baseProcessAgentBinding = useProcessAgentBinding({
    document: awaitingHostConversation ? null : openDocument,
    fixture: fixtureProcessAgentConfiguration,
  });
  const processAgentBinding = useMemo(
    () =>
      baseProcessAgentBinding === null
        ? null
        : {
            ...baseProcessAgentBinding,
            conversationId: brunchEvaluationConversationIdFrom(
              baseProcessAgentBinding.conversationId,
            ),
          },
    [baseProcessAgentBinding],
  );
  const conversationId = processAgentBinding?.conversationId ?? null;
  const conversationWords = useConversationWords(actorKey, conversationId);
  // Words are edited from Voice mode, so they apply only while Voice is on.
  const wordsActive =
    selected && voice.enabled && words.enabled && conversationId !== null;
  const readWords = useCallback(
    (): readonly VoiceWord[] =>
      wordsActive
        ? conversationWords.entries.map(({ spelling, pronunciation }) => ({
            spelling,
            ...(pronunciation === undefined ? {} : { pronunciation }),
          }))
        : [],
    [wordsActive, conversationWords.entries],
  );
  // Each binding gets its own non-persisted approval authority. This is state
  // reset on a new binding, not a memo keyed on it: the coordinator reads
  // nothing from the binding, so the React Compiler would create it only once.
  const [mutationApproval, setMutationApproval] = useState(() => ({
    binding: processAgentBinding,
    coordinator: createBrunchMutationApprovalCoordinator(),
  }));
  if (mutationApproval.binding !== processAgentBinding) {
    setMutationApproval({
      binding: processAgentBinding,
      coordinator: createBrunchMutationApprovalCoordinator(),
    });
  }
  // The panel stays mounted when the binding changes, so a replaced authority
  // must settle the approvals still waiting on it.
  useEffect(() => {
    const { coordinator } = mutationApproval;
    coordinator.open();
    return () => coordinator.close();
  }, [mutationApproval]);
  // A registered widget replaces the tool's row, so only calls still waiting
  // for a decision render as approvals.
  const mutationApprovalTools = useBrunchMutationApprovalTools(
    mutationApproval.coordinator,
    hostSave,
  );
  const hostSaveTool = useMemo(
    () =>
      hostSave === undefined
        ? undefined
        : createHashPetrinautSaveTool(hostSave),
    [hostSave],
  );
  const processAgentSession = useProcessAgentSession({
    binding: processAgentBinding,
    brunchSelected: selected,
    actorKey,
    legacyActorHeader,
    chatEndpoint,
    fetch: hostFetch,
    successorWeb,
  });
  const { conversationTracker, flueClientPromise, successorConversation } =
    processAgentSession;
  // Failures the host contains — a stopped batch operation, an unrecordable
  // transition, a lost history observation, a failed server tool, a dropped
  // update stream — resolve normally for the panel and the model; this is
  // where they become visible.
  const { captureException } = use(ErrorTrackerContext);
  const reportBrunchFailure = useCallback(
    (
      failureSource: string,
      error: unknown,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ) =>
      captureException(error, {
        source: `brunch.${failureSource}`,
        ...(tags === undefined ? {} : { tags }),
      }),
    [captureException],
  );
  const constructionBrowser = useMemo(
    () =>
      selected && processAgentBinding !== null
        ? { binding: processAgentBinding }
        : undefined,
    [selected, processAgentBinding],
  );
  const dynamicClientToolNames =
    constructionBrowser === undefined
      ? undefined
      : brunchPetrinautClientToolNames;
  const constructionClientTools = selected
    ? brunchPetrinautClientToolNames
    : undefined;
  const flueAdapter = useMemo(
    () =>
      createBrunchFlueAdapter(
        {
          clientToolNames:
            constructionClientTools ?? canonicalPetrinautClientToolNames,
          dynamicClientToolNames,
        },
        {
          onInvalidReopenedMetadata: ({ messageId, error }) =>
            reportBrunchFailure("reopened-metadata", error, { messageId }),
        },
      ),
    [constructionClientTools, dynamicClientToolNames, reportBrunchFailure],
  );
  const observedFlueHistory = useFlueChatHistory(
    flueClientPromise,
    conversationId ?? "",
    flueAdapter,
  );
  const reportInvalidReopenedMetadata = useCallback(
    ({ messageId, error }: { messageId: string; error: unknown }) =>
      reportBrunchFailure("reopened-metadata", error, { messageId }),
    [reportBrunchFailure],
  );
  const successorHistory = useSuccessorChatHistory(successorConversation, {
    onInvalidMetadata: reportInvalidReopenedMetadata,
  });
  const { followStream, settleStop } = successorHistory;
  const flueHistory =
    successorConversation === null ? observedFlueHistory : successorHistory;
  const requestStop = useMemo(() => {
    if (successorConversation !== null)
      return async () => {
        const stopped = await requestSuccessorStop(
          successorConversation,
          conversationTracker,
        );
        settleStop();
        return stopped;
      };
    if (flueClientPromise !== null)
      return () => requestFlueStop(flueClientPromise, conversationTracker);
    return null;
  }, [
    successorConversation,
    flueClientPromise,
    conversationTracker,
    settleStop,
  ]);
  const stopOnLeave = useMemo(() => {
    if (successorConversation !== null)
      return (stillWanted: () => boolean) =>
        requestSuccessorStopIfStillWanted(
          successorConversation,
          conversationTracker,
          stillWanted,
        );
    if (flueClientPromise !== null)
      return (stillWanted: () => boolean) =>
        requestFlueStopIfStillWanted(
          flueClientPromise,
          conversationTracker,
          stillWanted,
        );
    return null;
  }, [successorConversation, flueClientPromise, conversationTracker]);
  useStopTurnOnLeave({
    editorHandle: editor?.handle ?? null,
    binding: processAgentBinding,
    session: {
      stop: stopOnLeave,
      tracker: conversationTracker,
      snapshot: flueHistory.snapshot,
    },
    onError: (error) => reportBrunchFailure("stop-on-leave", error),
  });
  const interviewRepliesAsked = countInterviewReplies(
    flueHistory.snapshot ?? { messages: [] },
  );
  const interviewClosing = isInterviewClosing(
    flueHistory.snapshot ?? { messages: [] },
  );
  // The user moves past the latest turn's highlights when they send the next
  // turn, before Flue admits it; a refused send does not bring them back. Only
  // a new canonical turn in the same conversation marks its own changes again.
  // A conversation Flue does not have yet is known to have no turn. Sent while
  // the history is still being read, a message moves past the latest turn of
  // the history first read, unless that turn is the one Flue's receipt for the
  // message names: nothing else orders a refused or unacknowledged message
  // against it, so a turn another tab opened meanwhile, or this tab's own
  // whose receipt was lost until a retry returns it, stays unmarked until the
  // next turn. Only the latest message counts: one sent after another moves
  // past whatever the earlier one opened.
  const historyKnown =
    flueHistory.snapshot !== undefined || flueHistory.phase === "absent";
  const latestTurnId = latestLedgerTurnId(
    flueHistory.snapshot ?? { messages: [] },
  );
  const [highlightDismissal, setHighlightDismissal] = useState<{
    readonly tracker: BrunchPanelConversationTracker;
    /**
     * The latest turn the user moved past: the latest the history showed when
     * they sent their message or, sent while it was still being read, the
     * latest of the history first read.
     */
    readonly turn?: { readonly id: string | undefined };
    /** The message the user sent last. */
    readonly messageId: string;
    /** The submission Flue's receipt names for it, once one arrives. */
    readonly submissionId?: string;
  }>();
  const dismissal =
    highlightDismissal?.tracker === conversationTracker
      ? highlightDismissal
      : undefined;
  if (dismissal !== undefined && dismissal.turn === undefined && historyKnown) {
    setHighlightDismissal({ ...dismissal, turn: { id: latestTurnId } });
  }
  const highlightChanges = !(
    dismissal &&
    historyKnown &&
    (dismissal.turn === undefined ? latestTurnId : dismissal.turn.id) ===
      latestTurnId &&
    !(
      dismissal.submissionId !== undefined &&
      flueHistory.snapshot?.messages.find(({ id }) => id === latestTurnId)
        ?.submissionId === dismissal.submissionId
    )
  );
  const replayBindingKey = constructionBrowser
    ? `${constructionBrowser.binding.documentId}:${constructionBrowser.binding.conversationId}`
    : undefined;
  const deriveCanonicalReplay = useCallback(
    async (snapshot: NonNullable<typeof flueHistory.snapshot>) => {
      if (constructionBrowser === undefined)
        return EMPTY_CANONICAL_PETRINAUT_REPLAY;
      return issuedCanonicalCallsFromHistory({ snapshot });
    },
    [constructionBrowser],
  );
  const flueReplayReadiness = useImmutableReplayBaseline<
    NonNullable<typeof flueHistory.snapshot>,
    CanonicalPetrinautReplay
  >({
    bindingKey: successorConversation === null ? replayBindingKey : undefined,
    emptyReplay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    historyPhase: flueHistory.phase,
    snapshot: flueHistory.snapshot,
    derive: deriveCanonicalReplay,
  });
  // The durable agents server's call records keep what the browser posted,
  // which its history doesn't. Without them a reload loses only the
  // revisions Brunch's changes produced: the server refuses to hand out a
  // call that started or ended.
  const deriveSuccessorReplay = useCallback(
    async (conversation: SuccessorConversation) => {
      try {
        return issuedCanonicalCallsFromBrowserCalls(
          await readSuccessorBrowserCalls(conversation),
        );
      } catch (error) {
        reportBrunchFailure("browser-call-replay", error);
        return EMPTY_CANONICAL_PETRINAUT_REPLAY;
      }
    },
    [reportBrunchFailure],
  );
  const successorReplayReadiness = useImmutableReplayBaseline<
    SuccessorConversation,
    CanonicalPetrinautReplay
  >({
    bindingKey: successorConversation === null ? undefined : replayBindingKey,
    emptyReplay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    historyPhase: undefined,
    snapshot: successorConversation ?? undefined,
    derive: deriveSuccessorReplay,
  });
  const canonicalReplayReadiness =
    successorConversation === null
      ? flueReplayReadiness
      : successorReplayReadiness;
  const canonicalHostTools = useMemo(() => {
    if (!constructionBrowser || !editor) return undefined;
    return createCanonicalPetrinautHostTools({
      handle: editor.handle,
      readTitle: editor.readTitle,
      replayReadiness: canonicalReplayReadiness,
    });
  }, [editor, canonicalReplayReadiness, constructionBrowser]);
  const mediationHistory = useVoiceMediationHistory(conversationId);
  const mapVoiceMessages = useSyncExternalStore(
    mediationHistory?.subscribe ?? subscribeToNothing,
    mediationHistory?.getSnapshot ?? readNothing,
    mediationHistory?.getSnapshot ?? readNothing,
  );
  useLayoutEffect(() => {
    mediationHistory?.sync(flueHistory.snapshot);
  }, [mediationHistory, flueHistory.snapshot]);
  useEffect(() => {
    if (flueHistory.error === undefined) return;
    reportBrunchFailure("history", flueHistory.error, {
      phase: flueHistory.phase ?? "unknown",
    });
  }, [flueHistory.error, flueHistory.phase, reportBrunchFailure]);
  const brunchVoiceMode = useMemo(
    () =>
      getBrunchVoiceMode(
        selected && voice.enabled && openAIVoiceConfig
          ? {
              ...openAIVoiceConfig,
              provider: voice.realtime ? "realtime" : "live",
            }
          : null,
        conversationTracker,
        flueHistory.settlements,
        flueHistory.snapshot,
        mediationHistory,
        interviewBudgetLevel,
        (toolCallId) => mutationApproval.coordinator.approvalState(toolCallId),
        readWords,
      ),
    [
      selected,
      conversationTracker,
      flueHistory.settlements,
      flueHistory.snapshot,
      interviewBudgetLevel,
      mediationHistory,
      mutationApproval,
      openAIVoiceConfig,
      readWords,
      voice.enabled,
      voice.realtime,
    ],
  );
  const { refresh: refreshHistory } = flueHistory;
  const brunchChatTransport = useMemo(() => {
    const submission = {
      interviewBudgetLevel,
      interviewRepliesAsked,
      readWords: () => readWords().map((word) => word.spelling),
      ...(versionLoad === undefined ? {} : { versionLoad }),
      onSubmission: (messageId: string) => {
        if (baseConstructionConversationId !== undefined) {
          pointer?.start(baseConstructionConversationId);
        }
        setHighlightDismissal({
          tracker: conversationTracker,
          // The latest turn the user saw when they sent the message,
          // or, while the history is being read, of the first read.
          ...(historyKnown ? { turn: { id: latestTurnId } } : {}),
          messageId,
        });
      },
    };
    const onAdmission = (admission: BrunchPanelAdmission["admission"]) => {
      refreshHistory();
      setHighlightDismissal((current) =>
        current?.tracker === conversationTracker &&
        conversationTracker.submissionForInput(current.messageId) ===
          admission.submissionId
          ? { ...current, submissionId: admission.submissionId }
          : current,
      );
    };
    if (successorConversation !== null && processAgentBinding !== null) {
      const transport = createBrunchSuccessorPanelTransport(
        successorConversation,
        conversationTracker,
        {
          ...submission,
          binding: processAgentBinding,
          onAdmission,
        },
      );
      return {
        reconnectToStream: async (options) => {
          const stream = await transport
            .reconnectToStream(options)
            .catch((error: unknown) => {
              if (error instanceof SuccessorReconnectBusy) return null;
              throw error;
            });
          if (stream !== null) return followStream(stream);
          // No turn left to follow, or no room yet to follow it: one may have
          // moved on since the history was read, so read what it left.
          refreshHistory();
          return null;
        },
        sendMessages: async (options) =>
          followStream(
            await transport.sendMessages(options),
            brunchSubmittedUserMessage(options.messages).messageId,
          ),
      } satisfies PetrinautAiChatTransport;
    }
    return flueClientPromise === null
      ? null
      : createBrunchPanelTransport(flueClientPromise, conversationTracker, {
          ...submission,
          ...(constructionBrowser
            ? {
                initialData: {
                  binding: constructionBrowser.binding,
                } satisfies SdcpnInitialData,
              }
            : {}),
          ...(conversationId === null
            ? {}
            : {
                liveToolStream: brunchLiveToolStream(
                  { actorKey, legacyActorHeader, fetch: hostFetch },
                  conversationId,
                ),
              }),
          adapter: flueAdapter,
          onAdmission,
          onToolOutputError: (event) =>
            reportBrunchFailure("server-tool", new Error(event.errorText), {
              submissionId: event.submissionId,
              toolCallId: event.toolCallId,
              toolName: event.toolName ?? "unknown",
            }),
          onReattach: (event) =>
            reportBrunchFailure("stream-reattach", event.error, {
              submissionId: event.submissionId,
              attempt: event.attempt,
            }),
          onSubmissionConflict: (conflict) =>
            reportBrunchFailure(
              "submission-conflict",
              new Error(
                "A retried message met an earlier admission of another payload; only the earlier payload reached the agent.",
              ),
              {
                messageId: conflict.messageId,
                submissionId: conflict.submissionId,
              },
            ),
          onDisconnect: refreshHistory,
        });
  }, [
    baseConstructionConversationId,
    pointer,
    conversationTracker,
    conversationId,
    constructionBrowser,
    flueAdapter,
    flueClientPromise,
    followStream,
    processAgentBinding,
    successorConversation,
    refreshHistory,
    historyKnown,
    interviewBudgetLevel,
    interviewRepliesAsked,
    latestTurnId,
    actorKey,
    legacyActorHeader,
    hostFetch,
    readWords,
    reportBrunchFailure,
    versionLoad,
  ]);

  /** How the open document admits, prepares and records a browser call, on either server. */
  const browserCallHost = useMemo(
    () => ({
      metadataFor: (toolCallId: string, output: unknown) =>
        canonicalHostTools?.clientToolResultMetadataFor(toolCallId, output),
      prepareInput: (call: {
        toolCallId: string;
        toolName: string;
        input: unknown;
      }) => {
        canonicalHostTools?.mapClientToolInput(call);
      },
      admit: createBrunchMutationAdmission(
        mutationApproval.coordinator,
        () => editor?.handle.doc(),
        hostSave,
      ),
      acceptsRevision: (expected: string) =>
        canonicalHostTools?.acceptsRevision(expected) ?? false,
    }),
    [canonicalHostTools, mutationApproval, hostSave, editor],
  );
  const flueBrowserCalls = useMemo(
    () =>
      constructionBrowser && flueClientPromise
        ? createInBandBrowserCalls({
            client: flueClientPromise,
            actorKey,
            legacyActorHeader,
            fetch: hostFetch,
            binding: constructionBrowser.binding,
            ...browserCallHost,
          })
        : undefined,
    [
      constructionBrowser,
      flueClientPromise,
      browserCallHost,
      actorKey,
      legacyActorHeader,
      hostFetch,
    ],
  );
  const successorBrowserCalls = useMemo(
    () =>
      constructionBrowser && successorConversation
        ? createSuccessorBrowserCalls({
            conversation: successorConversation,
            binding: constructionBrowser.binding,
            ...browserCallHost,
          })
        : undefined,
    [constructionBrowser, successorConversation, browserCallHost],
  );
  const inBandBrowserTools = successorBrowserCalls ?? flueBrowserCalls;
  const callsOpenInOtherTabs = useSyncExternalStore(
    successorBrowserCalls?.openInOtherTabs.subscribe ?? subscribeToNothing,
    successorBrowserCalls?.openInOtherTabs.getSnapshot ?? readNothing,
    successorBrowserCalls?.openInOtherTabs.getSnapshot ?? readNothing,
  );
  const resolveToolPresentation = useMemo(
    () =>
      callsOpenInOtherTabs === undefined
        ? resolveBrunchToolPresentation
        : withCallsOpenInOtherTabs(
            resolveBrunchToolPresentation,
            callsOpenInOtherTabs,
          ),
    [callsOpenInOtherTabs],
  );

  const reportHandEditRefusal = useCallback(
    ({ status, reason }: { status: number; reason: string }) =>
      reportBrunchFailure("hand-edit-report", new Error(reason), { status }),
    [reportBrunchFailure],
  );
  const reportingBrowserTools = useHandEditReports({
    conversation: successorConversation,
    binding: processAgentBinding,
    handle: editor?.handle ?? null,
    browserCalls: inBandBrowserTools,
    onRefused: reportHandEditRefusal,
  });

  const draftInteractiveTool = useMemo(
    () =>
      constructionBrowser && editor && flueClientPromise && flueBrowserCalls
        ? createBrunchDraftExperimentInteractiveTool({
            browserCalls: flueBrowserCalls,
            readTitle: editor.readTitle,
            handle: editor.handle,
            readDraftAuthority: async (toolCallId) => {
              const client = await flueClientPromise;
              return resolveDraftAuthorityFromHistory(
                await client.history(),
                toolCallId,
              );
            },
          })
        : undefined,
    [editor, flueClientPromise, flueBrowserCalls, constructionBrowser],
  );
  const assistant = useMemo((): PetrinautAiAssistant | null => {
    if (requestStop === null || brunchChatTransport === null) {
      return null;
    }
    const activityIdentities =
      constructionBrowser && flueHistory.ready
        ? flueHistory.phase === "absent"
          ? []
          : flueHistory.snapshot === undefined
            ? undefined
            : foldBrunchLedgerHistory(flueHistory.snapshot.messages)
                .activityIdentities
        : undefined;
    return {
      actionsInputMode: "voice",
      headerActions:
        wordsActive && conversationWords.key ? (
          <WordsHeaderAction
            key={conversationWords.key}
            entries={conversationWords.entries}
            notice={conversationWords.notice}
            save={conversationWords.save}
          />
        ) : undefined,
      additionalTab: constructionBrowser
        ? {
            label: "Ledger",
            activityIdentities,
            content: (
              <BrunchLedgerTab
                conversationId={constructionBrowser.binding.conversationId}
                messages={flueHistory.snapshot?.messages ?? []}
                highlightChanges={highlightChanges}
                versionLoaded={versionLoad !== undefined}
              />
            ),
          }
        : undefined,
      primaryLabel: "Chat",
      starterChips,
      mapMessagesForDisplay: (messages: PetrinautAiMessage[]) => {
        const shown = showLedgerComments(messages);
        const withNotes = withInterviewBudgetLevelChanges(
          shown,
          interviewBudgetLevelChanges,
          conversationId,
        );
        return mapVoiceMessages?.(withNotes) ?? withNotes;
      },
      renderSystemMessage: (message: PetrinautAiMessage) => {
        const change = interviewBudgetLevelChanges.find(
          (entry) => entry.message.id === message.id,
        );
        return change ? (
          <InterviewBudgetNote level={change.level} />
        ) : undefined;
      },
      resolveToolPresentation,
      workingLabel: "Working…",
      renderComposerControl: (context: PetrinautAiComposerControlContext) => {
        const admittedContext: PetrinautAiComposerControlContext = {
          ...context,
          submitText: (input) =>
            conversationTracker.submitTextWithAdmission(
              context.submitText,
              input,
            ),
        };
        return (
          <>
            <WithBrunchEditorApi>
              {(api) => (
                <>
                  <BrunchLedgerCommentsBar
                    context={admittedContext}
                    net={api.document.net}
                  />
                  <BrunchExperimentFollowUp
                    context={admittedContext}
                    net={api.document.net}
                  />
                </>
              )}
            </WithBrunchEditorApi>
            {interviewBudgetEnabled && (
              <InterviewBudgetControl
                level={interviewBudgetLevel}
                onChange={(level) => {
                  if (level === interviewBudgetLevel) return;
                  const change = createInterviewBudgetLevelChange(
                    context.conversationId,
                    context.messages,
                    { from: interviewBudgetLevel, to: level },
                  );
                  if (change)
                    setInterviewBudgetLevelChanges((changes) =>
                      recordInterviewBudgetLevelChange(changes, change),
                    );
                  setInterviewBudgetLevel(level);
                }}
              />
            )}
          </>
        );
      },
      renderComposerStatus: (context: PetrinautAiComposerControlContext) =>
        interviewBudgetEnabled ? (
          <InterviewBudgetPill
            level={interviewBudgetLevel}
            context={context}
            asked={interviewRepliesAsked}
            closing={interviewClosing}
          />
        ) : null,
      ...(conversationId === null ? {} : { conversationId }),
      canClearMessages: true,
      // These exact-name tools override the static registry only while a
      // document binding is attached. Every other canonical capability remains
      // on Petrinaut's registry.
      inBandBrowserTools: reportingBrowserTools,
      automaticTools: [
        ...(canonicalHostTools?.tools ?? []),
        ...(canonicalHostTools ? (hostTools ?? []) : []),
        ...(canonicalHostTools && hostSaveTool ? [hostSaveTool] : []),
      ],
      // The automatic tools run against the handle the editor shows.
      ...(editor === null ? {} : { documentHandle: editor.handle }),
      interactiveTools: [
        ...(reportingBrowserTools ? mutationApprovalTools : []),
        ...(draftInteractiveTool ? [draftInteractiveTool] : []),
      ],
      transport: brunchChatTransport,
      requestStop,
      followMessages: {
        // This closure and `messages` below describe the same observed
        // snapshot, never a later mutable settlement cache.
        canReplace: () =>
          conversationTracker.canReplaceMessages(flueHistory.snapshot),
        // Flue's observation follows a running turn itself; the durable server's history does not.
        ...(successorConversation === null
          ? {}
          : { resumeOnOpen: flueHistory.phase === "live" }),
      },
      messages: flueHistory.messages,
      onClearMessages: () => {
        if (currentNetId === null || pointer === null) return;
        conversationWords.clear();
        const initialId = ordinaryConstructionConversationIdFrom(currentNetId);
        const nextId = `${initialId}:${crypto.randomUUID()}`;
        pointer.replace(nextId);
        setFreshConversationIds((current) => ({
          ...current,
          [currentNetId]: nextId,
        }));
      },
      ...(brunchVoiceMode
        ? {
            renderVoiceMode: brunchVoiceMode,
          }
        : {}),
    };
  }, [
    brunchChatTransport,
    brunchVoiceMode,
    canonicalHostTools,
    constructionBrowser,
    conversationId,
    conversationWords,
    conversationTracker,
    currentNetId,
    pointer,
    draftInteractiveTool,
    editor,
    flueHistory.messages,
    flueHistory.phase,
    flueHistory.ready,
    flueHistory.snapshot,
    highlightChanges,
    hostTools,
    hostSaveTool,
    interviewBudgetEnabled,
    interviewBudgetLevel,
    interviewBudgetLevelChanges,
    interviewClosing,
    interviewRepliesAsked,
    mapVoiceMessages,
    mutationApprovalTools,
    reportingBrowserTools,
    requestStop,
    resolveToolPresentation,
    setInterviewBudgetLevel,
    starterChips,
    successorConversation,
    versionLoad,
    wordsActive,
  ]);

  return {
    assistant,
    openAIVoiceConfig: selected ? openAIVoiceConfig : null,
    backend: successorWeb === undefined ? "flue" : "successor",
  };
};
