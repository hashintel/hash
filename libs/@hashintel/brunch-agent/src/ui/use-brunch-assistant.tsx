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
  type BrunchFetch,
} from "../client/brunch-flue-client";
import {
  BrunchPanelConversationTracker,
  createBrunchPanelTransport,
} from "../client/brunch-panel-transport";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../client/conversation/brunch-conversation-id";
import { requestFlueStop } from "../client/request-flue-stop";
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
import { useLatest } from "./shared/use-latest";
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
  issuedCanonicalCallsFromHistory,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
  type CanonicalPetrinautHostToolsInput,
  type CanonicalPetrinautReplay,
} from "./tools/brunch-petrinaut-tools";
import { resolveBrunchToolPresentation } from "./tools/brunch-tool-presentation";
import { createHashPetrinautSaveTool } from "./tools/hash-petrinaut-save";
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

import type { VoiceWord } from "../shared/voice-words";
import type { PetrinautAiComposerControlContext } from "./chat/ai-assistant-composer-control";
import type { PetrinautAiMessage } from "./chat/ai-assistant-panel";
import type { PetrinautAiAutomaticTool } from "./chat/ai-automatic-tool";
import type { PetrinautAiAssistant } from "./chat/petrinaut";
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

/**
 * Whether the history the panel shows is out of date: the observation keeps
 * its last record while it reconnects or after it fails.
 */
export const messagesOutOfDateOf = (
  history: Pick<ReturnType<typeof useFlueChatHistory>, "messages" | "phase">,
): boolean =>
  history.messages !== undefined &&
  (history.phase === "connecting" || history.phase === "error");

const createConversationTrackerFor = (
  _conversationId: string | null,
): BrunchPanelConversationTracker => new BrunchPanelConversationTracker();

type BrunchSessionScope = Pick<
  Parameters<typeof useBrunchAssistant>[0],
  "actorKey" | "legacyActorHeader" | "chatEndpoint"
>;

/** Who the session acts as and where it connects, in key order. */
const brunchSessionScopeOf = (session: BrunchSessionScope) =>
  [
    session.actorKey,
    session.legacyActorHeader ?? false,
    session.chatEndpoint,
  ] as const;

/**
 * Which actor, actor header and endpoint a set of `useBrunchAssistant` props
 * names. A change of any of them starts the hook afresh, so `BrunchProvider`
 * remounts the session on this key: the hook's own state (the conversation
 * Clear picked, the approval coordinator's standing consent) belongs to one
 * actor at one endpoint. The open document and the host's pointer stay out:
 * the pointer gains a conversation id when the conversation is first stored,
 * mid-turn, and remounting then would lose the turn in progress.
 */
export const brunchSessionScopeKeyOf = (session: BrunchSessionScope): string =>
  JSON.stringify(brunchSessionScopeOf(session));

/** The `useBrunchAssistant` props that say which session they describe. */
export type BrunchSessionProps = BrunchSessionScope &
  Pick<
    Parameters<typeof useBrunchAssistant>[0],
    "openDocument" | "conversationPointer"
  >;

/**
 * The conversation the session binds for a document: the one it picked itself
 * after Clear, else the one the pointer names, which is the document's first
 * when the pointer stores none; `undefined` while the pointer is read.
 */
const conversationToBind = (
  pointer: Pick<BrunchConversationPointer, "conversationId">,
  documentId: string,
  picked: Readonly<Record<string, string>>,
): string | undefined => {
  const pickedId = picked[documentId];
  if (pickedId !== undefined) return pickedId;
  const storedId = pointer.conversationId;
  return storedId === undefined
    ? undefined
    : (storedId ?? ordinaryConstructionConversationIdFrom(documentId));
};

const useProcessAgentSession = (
  input: BrunchConnection & {
    readonly binding: ProcessAgentBinding | null;
    readonly brunchSelected: boolean;
  },
) => {
  return useMemo(() => {
    const conversationTracker = createConversationTrackerFor(
      input.binding?.conversationId ?? null,
    );
    const flueClientPromise =
      input.brunchSelected && input.binding !== null
        ? createBrunchFlueClient(
            {
              actorKey: input.actorKey,
              legacyActorHeader: input.legacyActorHeader,
              chatEndpoint: input.chatEndpoint,
              fetch: input.fetch,
            },
            input.binding.conversationId,
          )
        : null;
    return { conversationTracker, flueClientPromise };
  }, [
    input.binding,
    input.brunchSelected,
    input.actorKey,
    input.legacyActorHeader,
    input.chatEndpoint,
    // A delegate whose identity never changes: it reads the latest `fetch`
    // the host passed, so a new one rebuilds nothing.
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

/** What `useBrunchAssistant` returns, with the props it still holds for. */
export interface BrunchSessionAssistant extends BrunchAssistant {
  /**
   * Whether what the hook returned holds for a session given these props: the
   * same actor, actor header, endpoint and document, and a pointer that leads
   * to the conversation the session is bound to. A pointer that catches up
   * with the conversation the session already chose (the document's first
   * once stored, or the one Clear picked) changes nothing, so the assistant
   * stays; one that names another conversation does not hold. It leaves out
   * `selected`, which `BrunchProvider` decides, the editor's handle, which a
   * version load replaces on the same document, and `fetch`, which the
   * session reads through a stable delegate.
   */
  readonly holdsFor: (session: BrunchSessionProps) => boolean;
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
}

/**
 * Brunch as the editor's assistant: binds the open document to its Flue
 * conversation and assembles the chat, the Ledger tab, Brunch's browser tools
 * and Voice. The connection `fetch` may change identity on any render: Brunch
 * makes each request with the latest one, and keeps the conversation's client,
 * tracker and turn in progress.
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
  highlightCode,
  lookupEntities,
  requestDraftReadings,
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
   * The host's entities for the composer's `#`, for a host whose signed-in
   * person has a graph. Pass one that keeps its identity while that person
   * and their scope do.
   */
  readonly lookupEntities?: PetrinautAiAssistant["lookupEntities"];
  /**
   * Readings of the composer's paused draft, for a host whose signed-in
   * person may ask for them. Pass one that keeps its identity while that
   * person and their scope do.
   */
  readonly requestDraftReadings?: PetrinautAiAssistant["requestDraftReadings"];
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
   * Highlight code blocks in the chat's replies. Off unless `true`: the
   * highlighter is then never loaded and code draws as plain text.
   */
  readonly highlightCode?: boolean;
}): BrunchSessionAssistant => {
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
  const baseConstructionConversationId = useMemo(
    () =>
      !selected || currentNetId === null || pointer === null
        ? undefined
        : conversationToBind(pointer, currentNetId, freshConversationIds),
    [selected, currentNetId, freshConversationIds, pointer],
  );
  // Callbacks read the pointer when they run, so a pointer that catches up
  // with the bound conversation rebuilds neither the transport nor the
  // assistant. A transport records its conversation only while the latest
  // pointer is still its document's: it calls `onSubmission` once its client
  // arrives, by which time another document may be open.
  const latestPointer = useLatest(pointer);
  const latestNetId = useLatest(currentNetId);
  const scopeKey = brunchSessionScopeKeyOf({
    actorKey,
    legacyActorHeader,
    chatEndpoint,
  });
  const hostKeepsPointer = conversationPointer !== undefined;
  const holdsFor = useCallback(
    (session: BrunchSessionProps) => {
      if (
        brunchSessionScopeKeyOf(session) !== scopeKey ||
        (session.openDocument?.documentId ?? null) !== currentNetId
      ) {
        return false;
      }
      if (session.conversationPointer === undefined) {
        return !hostKeepsPointer;
      }
      // Unselected or without a document, the session binds no conversation.
      return (
        hostKeepsPointer &&
        (!selected ||
          currentNetId === null ||
          conversationToBind(
            session.conversationPointer,
            currentNetId,
            freshConversationIds,
          ) === baseConstructionConversationId)
      );
    },
    [
      scopeKey,
      currentNetId,
      hostKeepsPointer,
      selected,
      freshConversationIds,
      baseConstructionConversationId,
    ],
  );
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
  const mutationApprovalTools = useBrunchMutationApprovalTools(hostSave);
  // The panel's view of the gate is the coordinator itself: it is built from
  // closures, so its methods are read unbound.
  const toolApprovals = mutationApproval.coordinator;
  const hostSaveTool = useMemo(
    () =>
      hostSave === undefined
        ? undefined
        : createHashPetrinautSaveTool(hostSave),
    [hostSave],
  );
  // The session is keyed on its owner, endpoint, binding and editor, not on the
  // identity of `fetch`: a host's requests go through this delegate, which
  // reads the latest `fetch` it passed. A host that passes none leaves each
  // request to its client's default.
  const latestHostFetch = useLatest(hostFetch);
  // Async, so a missing `fetch` reaches callers as a rejection, as `fetch`'s
  // own failures do; the browser-call lease attaches only `.catch`.
  const hostFetchDelegate = useCallback<BrunchFetch>(
    async (...args) => {
      if (latestHostFetch.current === undefined) {
        throw new Error(
          "The Brunch session requires a host `fetch` for this request, and its host passes none",
        );
      }
      return latestHostFetch.current(...args);
    },
    [latestHostFetch],
  );
  const connectionFetch =
    hostFetch === undefined ? undefined : hostFetchDelegate;
  const processAgentSession = useProcessAgentSession({
    binding: processAgentBinding,
    brunchSelected: selected,
    actorKey,
    legacyActorHeader,
    chatEndpoint,
    fetch: connectionFetch,
  });
  const { conversationTracker, flueClientPromise } = processAgentSession;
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
  const flueHistory = useFlueChatHistory(
    flueClientPromise,
    conversationId ?? "",
    flueAdapter,
  );
  useStopTurnOnLeave({
    editorHandle: editor?.handle ?? null,
    binding: processAgentBinding,
    session: {
      client: flueClientPromise,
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
  const canonicalReplayReadiness = useImmutableReplayBaseline<
    NonNullable<typeof flueHistory.snapshot>,
    CanonicalPetrinautReplay
  >({
    bindingKey: replayBindingKey,
    emptyReplay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    historyPhase: flueHistory.phase,
    snapshot: flueHistory.snapshot,
    derive: deriveCanonicalReplay,
  });
  const canonicalHostTools = useMemo(() => {
    if (!constructionBrowser || !editor) return undefined;
    return createCanonicalPetrinautHostTools({
      handle: editor.handle,
      readTitle: editor.readTitle,
      replayReadiness: canonicalReplayReadiness,
    });
  }, [editor, canonicalReplayReadiness, constructionBrowser]);
  useEffect(() => () => canonicalHostTools?.dispose(), [canonicalHostTools]);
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
  const brunchChatTransport = useMemo(
    () =>
      flueClientPromise === null
        ? null
        : createBrunchPanelTransport(flueClientPromise, conversationTracker, {
            interviewBudgetLevel,
            interviewRepliesAsked,
            readWords: () => readWords().map((word) => word.spelling),
            ...(versionLoad === undefined ? {} : { versionLoad }),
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
                    { actorKey, legacyActorHeader, fetch: connectionFetch },
                    conversationId,
                  ),
                }),
            adapter: flueAdapter,
            onAdmission: (admission) => {
              refreshHistory();
              setHighlightDismissal((current) =>
                current?.tracker === conversationTracker &&
                conversationTracker.submissionForInput(current.messageId) ===
                  admission.submissionId
                  ? { ...current, submissionId: admission.submissionId }
                  : current,
              );
            },
            onSubmission: (messageId) => {
              if (
                baseConstructionConversationId !== undefined &&
                latestNetId.current === currentNetId
              ) {
                latestPointer.current?.start(baseConstructionConversationId);
              }
              setHighlightDismissal({
                tracker: conversationTracker,
                // The latest turn the user saw when they sent the message,
                // or, while the history is being read, of the first read.
                ...(historyKnown ? { turn: { id: latestTurnId } } : {}),
                messageId,
              });
            },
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
          }),
    [
      baseConstructionConversationId,
      currentNetId,
      latestPointer,
      latestNetId,
      conversationTracker,
      conversationId,
      constructionBrowser,
      flueAdapter,
      flueClientPromise,
      refreshHistory,
      historyKnown,
      interviewBudgetLevel,
      interviewRepliesAsked,
      latestTurnId,
      actorKey,
      legacyActorHeader,
      connectionFetch,
      readWords,
      reportBrunchFailure,
      versionLoad,
    ],
  );

  const inBandBrowserTools = useMemo(
    () =>
      constructionBrowser && flueClientPromise
        ? createInBandBrowserCalls({
            client: flueClientPromise,
            actorKey,
            legacyActorHeader,
            fetch: connectionFetch,
            binding: constructionBrowser.binding,
            metadataFor: (toolCallId, output, handed) =>
              canonicalHostTools?.clientToolResultMetadataFor(
                toolCallId,
                output,
                handed,
              ),
            prepareInput: (call) => {
              canonicalHostTools?.mapClientToolInput(call);
            },
            forgetCall: (toolCallId) =>
              canonicalHostTools?.forgetCall(toolCallId),
            admit: createBrunchMutationAdmission({
              approval: mutationApproval.coordinator,
              readDefinition: () => editor?.handle.doc(),
              netIsAsModelBuiltIt: () =>
                canonicalHostTools?.netIsAsModelBuiltIt() ?? false,
              forgetModelChange: () => canonicalHostTools?.forgetModelChange(),
              hostSave,
            }),
            acceptsRevision: (expected) =>
              canonicalHostTools?.acceptsRevision(expected) ?? false,
          })
        : undefined,
    [
      constructionBrowser,
      flueClientPromise,
      canonicalHostTools,
      mutationApproval,
      actorKey,
      legacyActorHeader,
      connectionFetch,
      hostSave,
      editor,
    ],
  );

  const draftInteractiveTool = useMemo(
    () =>
      constructionBrowser && editor && flueClientPromise && inBandBrowserTools
        ? createBrunchDraftExperimentInteractiveTool({
            browserCalls: inBandBrowserTools,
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
    [editor, flueClientPromise, inBandBrowserTools, constructionBrowser],
  );
  const assistant = useMemo((): PetrinautAiAssistant | null => {
    if (flueClientPromise === null || brunchChatTransport === null) {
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
      ...(lookupEntities === undefined ? {} : { lookupEntities }),
      ...(requestDraftReadings === undefined ? {} : { requestDraftReadings }),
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
      resolveToolPresentation: resolveBrunchToolPresentation,
      workingLabel: "Working…",
      highlightCode,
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
      inBandBrowserTools,
      automaticTools: [
        ...(canonicalHostTools?.tools ?? []),
        ...(canonicalHostTools ? (hostTools ?? []) : []),
        ...(canonicalHostTools && hostSaveTool ? [hostSaveTool] : []),
      ],
      // The automatic tools run against the handle the editor shows.
      ...(editor === null ? {} : { documentHandle: editor.handle }),
      interactiveTools: [
        ...(inBandBrowserTools ? mutationApprovalTools : []),
        ...(draftInteractiveTool ? [draftInteractiveTool] : []),
      ],
      ...(inBandBrowserTools ? { toolApprovals } : {}),
      messagesOutOfDate: messagesOutOfDateOf({
        messages: flueHistory.messages,
        phase: flueHistory.phase,
      }),
      transport: brunchChatTransport,
      requestStop: () =>
        requestFlueStop(flueClientPromise, conversationTracker),
      followMessages: {
        // This closure and `messages` below describe the same observed
        // snapshot, never a later mutable settlement cache.
        canReplace: () =>
          conversationTracker.canReplaceMessages(flueHistory.snapshot),
      },
      messages: flueHistory.messages,
      onClearMessages: () => {
        const currentPointer = latestPointer.current;
        if (currentNetId === null || currentPointer === null) return;
        conversationWords.clear();
        const initialId = ordinaryConstructionConversationIdFrom(currentNetId);
        const nextId = `${initialId}:${crypto.randomUUID()}`;
        currentPointer.replace(nextId);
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
    latestPointer,
    draftInteractiveTool,
    requestDraftReadings,
    editor,
    flueClientPromise,
    flueHistory.messages,
    flueHistory.phase,
    flueHistory.ready,
    flueHistory.snapshot,
    highlightChanges,
    highlightCode,
    hostTools,
    hostSaveTool,
    inBandBrowserTools,
    interviewBudgetEnabled,
    interviewBudgetLevel,
    interviewBudgetLevelChanges,
    interviewClosing,
    interviewRepliesAsked,
    lookupEntities,
    mapVoiceMessages,
    mutationApprovalTools,
    setInterviewBudgetLevel,
    starterChips,
    toolApprovals,
    versionLoad,
    wordsActive,
  ]);

  return {
    assistant,
    openAIVoiceConfig: selected ? openAIVoiceConfig : null,
    holdsFor,
  };
};
