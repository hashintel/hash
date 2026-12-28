import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import {
  browserExecutedToolNames,
  getInterviewBudget,
  latestLedgerTurnId,
  projectLedger,
} from "@hashintel/brunch-agent";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";

import { openSession, type PageSession } from "../../flue/open-session";
import { createHashPetrinautSaveTool } from "../../hosts/hash/hash-petrinaut-save";
import {
  browserConversationPointer,
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
  type BrunchConversationPointer,
} from "../../hosts/petrinaut/document-conversation";
import { approvalOptionsFor } from "../../tools/approval-policy";
import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
  useBrunchMutationApprovalTools,
} from "../cards/brunch-mutation-approval";
import { resolveBrunchToolPresentation } from "../cards/brunch-tool-presentation";
import {
  createBrunchDraftExperimentInteractiveTool,
  resolveDraftAuthorityFromHistory,
} from "../cards/draft-experiment/draft-experiment-card";
import { BrunchExperimentFollowUp } from "../cards/draft-experiment/experiment-follow-up";
import { WithBrunchEditorApi } from "../editor-api";
import { showLedgerComments } from "../ledger/comment-messages";
import { LedgerCommentsBar } from "../ledger/comments-bar";
import { emptyLedgerHistory, foldLedgerHistory } from "../ledger/history";
import { shownLedgerAddresses } from "../ledger/pane";
import { LedgerTab } from "../ledger/tab";
import { useLatest } from "../shared/use-latest";
import { useVoiceMediationHistory } from "../voice/history/use-voice-mediation-history";
import { useConversationWords } from "../voice/use-conversation-words";
import { WordsHeaderAction } from "../voice/words-configurer";
import {
  createEditorBrowserCalls,
  editRefusalOutput,
  type EditorBrowserCalls,
  type SessionEditor,
} from "./editor-browser-calls";
import {
  InterviewBudgetControl,
  InterviewBudgetNote,
  InterviewBudgetPill,
} from "./interview-budget-control";
import {
  createInterviewBudgetLevelChange,
  recordInterviewBudgetLevelChange,
  withInterviewBudgetLevelChanges,
  type InterviewBudgetLevelChange,
} from "./use-brunch-assistant/interview-budget-level-changes";
import {
  countInterviewReplies,
  isInterviewClosing,
} from "./use-brunch-assistant/interview-replies";
import { createSessionHostTools } from "./use-brunch-assistant/session-host-tools";
import {
  useProcessAgentBinding,
  type FixtureProcessAgentConfiguration,
  type ProcessAgentBinding,
} from "./use-brunch-assistant/use-process-agent-binding";

import type { VoiceWord } from "../../../contracts/voice/voice-words";
import type { FlueConnection, BrunchFetch } from "../../flue/connection";
import type { BrunchHostSave } from "../../hosts/hash/hash-petrinaut-save";
import type { CanonicalPetrinautHostToolsInput } from "../../hosts/petrinaut/brunch-petrinaut-tools";
import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type { PetrinautAiComposerControlContext } from "../../hosts/petrinaut/composer-control";
import type { CommittedObservation } from "../../session/server-record";
import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import type { OpenAIVoiceConfig } from "../voice/session/voice-interview-control";
import type {
  BrunchComposerHandle,
  BrunchPanelConfig,
  BrunchPanelSession,
} from "./petrinaut";
import type {
  InterviewBudgetLevel,
  PetrinautSubmissionContext,
  VersionLoad,
} from "@hashintel/brunch-agent";

export type { VersionLoad } from "@hashintel/brunch-agent";
export type { SessionEditor } from "./editor-browser-calls";

const subscribeToNothing = () => () => {};
const readNothing = () => undefined;

/** A number for each object a session is keyed on, so that a replacement keys anew. */
const objectSerials = new WeakMap<object, number>();
let nextObjectSerial = 0;
const serialOf = (object: object): number => {
  let serial = objectSerials.get(object);
  if (serial === undefined) {
    nextObjectSerial += 1;
    serial = nextObjectSerial;
    objectSerials.set(object, serial);
  }
  return serial;
};

/** The page session open for one owner, binding and editor, with what it runs. */
type OpenedSession = {
  readonly key: string;
  readonly session: PageSession;
  readonly binding: ProcessAgentBinding;
  /** The document's handle and title the session's tools run against. */
  readonly document: BrunchEditorDocument;
  readonly editorCalls: EditorBrowserCalls;
  readonly hostTools: ReturnType<typeof createSessionHostTools>;
  /** What the chat reaches of the session. */
  readonly panel: BrunchPanelSession;
};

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

/**
 * Who a host turn belongs to beside its editor: the actor, actor header and
 * endpoint the session acts as, and the conversation. The Ledger's pending
 * comments and an experiment's follow-up keep their attempt for this owner
 * alone, so another owner of the same editor neither sees nor sends it.
 */
export const hostTurnOwnerOf = (
  session: BrunchSessionScope,
  conversationId: string,
): string => JSON.stringify([...brunchSessionScopeOf(session), conversationId]);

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
   * Brunch's panel configuration for `BrunchAssistantContext`, or `null`
   * while Brunch is not selected or no document is bound.
   */
  readonly assistant: BrunchPanelConfig | null;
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
  pluginEditor = null,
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
}: FlueConnection & {
  /**
   * The editor shows Brunch's assistant. Brunch reads no history and opens no
   * connection otherwise.
   */
  readonly selected: boolean;
  /**
   * The editor Brunch's content is mounted in, through the Brunch plugin's
   * `api`, or `null` while none is. The session opens only on an editor of
   * the open document's handle, and ends when another editor replaces it.
   */
  readonly pluginEditor?: SessionEditor | null;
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
  readonly starterChips?: BrunchPanelConfig["starterChips"];
  /**
   * The host's entities for the composer's `#`, for a host whose signed-in
   * person has a graph. Pass one that keeps its identity while that person
   * and their scope do.
   */
  readonly lookupEntities?: BrunchPanelConfig["lookupEntities"];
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
  // A registered widget replaces the tool's row, so only calls still waiting
  // for a decision render as approvals.
  const mutationApprovalTools = useBrunchMutationApprovalTools(hostSave);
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
  // One page session for the owner, endpoint, binding and actual editor: the
  // content's plugin editor must be an editor of the open document's handle.
  // A replaced editor, even of the same document and conversation, ends the
  // old session and opens another; a new `fetch`, a context-only version load
  // or the pointer catching up with the bound conversation does not.
  const sessionKey =
    selected &&
    processAgentBinding !== null &&
    editor !== null &&
    pluginEditor !== null &&
    pluginEditor.api.document.id === editor.handle.id
      ? JSON.stringify([
          scopeKey,
          processAgentBinding.documentId,
          processAgentBinding.conversationId,
          serialOf(pluginEditor.api.document),
          serialOf(editor.handle),
        ])
      : null;
  const [opened, setOpened] = useState<OpenedSession | null>(null);
  const current = opened?.key === sessionKey ? opened : null;
  const committed = useSyncExternalStore<CommittedObservation | undefined>(
    current?.session.committed.subscribe ?? subscribeToNothing,
    current?.session.committed.getSnapshot ?? readNothing,
    current?.session.committed.getSnapshot ?? readNothing,
  );
  const committedMessages = committed?.messages;
  // The layout effect that syncs the Voice history depends on this object, and
  // each sync searches the messages for every saved spoken turn.
  const conversation = useMemo(
    () =>
      committedMessages === undefined
        ? undefined
        : { messages: committedMessages, settlements: committed?.settlements },
    [committedMessages, committed?.settlements],
  );
  const historyPhase = committed?.phase;
  const interviewRepliesAsked = countInterviewReplies(
    conversation ?? { messages: [] },
  );
  const interviewClosing = isInterviewClosing(conversation ?? { messages: [] });
  // The user moves past the latest turn's highlights when they send the next
  // turn, before Flue admits it; a refused send does not bring them back. Only
  // a new canonical turn in the same conversation marks its own changes again.
  // A conversation Flue does not have yet is known to have no turn. Sent while
  // the history is still being read, a message moves past the latest turn of
  // the history first read, unless that turn is the one Flue's admission of
  // the message names: nothing else orders a refused or unacknowledged message
  // against it, so a turn another tab opened meanwhile stays unmarked until
  // the next turn. Only the latest message counts: one sent after another
  // moves past whatever the earlier one opened.
  const historyKnown = conversation !== undefined || historyPhase === "absent";
  const latestTurnId = latestLedgerTurnId(conversation ?? { messages: [] });
  const [highlightDismissal, setHighlightDismissal] = useState<{
    /** The session the message was sent on. */
    readonly sessionKey: string;
    /**
     * The latest turn the user moved past: the latest the history showed when
     * they sent their message or, sent while it was still being read, the
     * latest of the history first read.
     */
    readonly turn?: { readonly id: string | undefined };
    /** The message the user sent last. */
    readonly messageId: string;
    /** The submission Flue admitted it as, once it is admitted. */
    readonly submissionId?: string;
  }>();
  const dismissal =
    highlightDismissal !== undefined &&
    highlightDismissal.sessionKey === sessionKey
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
      conversation?.messages.find(({ id }) => id === latestTurnId)
        ?.submissionId === dismissal.submissionId
    )
  );

  // What the session reads when it runs, rather than when it opened: the
  // host context a send carries, the host's tools, and where failures go.
  const latestSessionInputs = useLatest({
    binding: processAgentBinding,
    document: editor,
    pluginEditor,
    baseConstructionConversationId,
    currentNetId,
    hostTools,
    hostSave,
    hostSaveTool,
    connection: {
      actorKey,
      legacyActorHeader,
      chatEndpoint,
      fetch: connectionFetch,
    },
    report: reportBrunchFailure,
    readContext: (): PetrinautSubmissionContext => {
      // Typed text is the only input while Voice is suspended.
      const budget = getInterviewBudget(
        interviewBudgetLevel,
        "text",
        interviewRepliesAsked,
      );
      // An empty context sends an ordinary message, which also clears
      // Brunch's words snapshot.
      return {
        ...(budget === undefined ? {} : { interviewBudget: budget }),
        words: readWords().map((word) => word.spelling),
        ...(versionLoad === undefined ? {} : { versionLoad }),
      };
    },
  });

  useEffect(() => {
    if (sessionKey === null) return;
    const inputs = latestSessionInputs.current;
    const {
      binding,
      document,
      pluginEditor: sessionEditor,
      connection,
      hostSave: sessionHostSave,
    } = inputs;
    if (binding === null || document === null || sessionEditor === null) {
      return;
    }
    // The pointer records this conversation only while its document is the
    // one open: a late send's admission must not write another's pointer.
    const sessionNetId = inputs.currentNetId;
    const sessionConversationId = inputs.baseConstructionConversationId;
    const report = (
      failureSource: string,
      error: unknown,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ) => latestSessionInputs.current.report(failureSource, error, tags);

    let ended = false;
    let session: PageSession | undefined;
    let hostTools: ReturnType<typeof createSessionHostTools> | undefined;
    let composer: BrunchComposerHandle | null = null;
    const editorCalls = createEditorBrowserCalls({
      editor: sessionEditor,
      handle: document.handle,
      automaticTools: () => {
        if (hostTools === undefined) return [];
        const latest = latestSessionInputs.current;
        return [
          ...hostTools.current().tools,
          ...(latest.hostTools ?? []),
          ...(latest.hostSaveTool === undefined ? [] : [latest.hostSaveTool]),
        ];
      },
    });

    void openSession({
      connection: {
        actorKey: connection.actorKey,
        ...(connection.legacyActorHeader === undefined
          ? {}
          : { legacyActorHeader: connection.legacyActorHeader }),
        chatEndpoint: connection.chatEndpoint,
        ...(connection.fetch === undefined
          ? {}
          : {
              fetch: (
                (fetch) => () =>
                  fetch
              )(connection.fetch),
            }),
      },
      binding,
      tools: {
        clientToolNames: browserExecutedToolNames,
        dynamicClientToolNames: browserExecutedToolNames,
      },
      // Until the session's first history is read, its host tools are not
      // made, and a call fails closed, as it does while their replay is pending.
      editor: {
        metadataFor: (toolCallId, output) =>
          hostTools?.current().clientToolResultMetadataFor(toolCallId, output),
        prepareInput: (call) => {
          hostTools?.current().mapClientToolInput(call);
        },
        acceptsRevision: (expected) =>
          hostTools?.current().acceptsRevision(expected) ?? false,
        forgetCall: (toolCallId) => hostTools?.current().forgetCall(toolCallId),
        execute: editorCalls.execute,
      },
      approvals: {
        createCoordinator: createBrunchMutationApprovalCoordinator,
        optionsFor: approvalOptionsFor,
        admissionFor: (approval) => {
          const admit = createBrunchMutationAdmission({
            approval,
            readDefinition: () => document.handle.doc(),
            netIsAsModelBuiltIt: () =>
              hostTools?.current().netIsAsModelBuiltIt() ?? false,
            forgetModelChange: () => hostTools?.current().forgetModelChange(),
            ...(sessionHostSave === undefined
              ? {}
              : { hostSave: sessionHostSave }),
          });
          // An edit the editor refuses now is refused before anyone is asked
          // to consent; one allowed while the editor turned read-only is
          // refused again when it runs.
          return async (call) => {
            const refused = editRefusalOutput(sessionEditor, call.toolName);
            return refused === null
              ? admit(call)
              : { admitted: false, output: refused };
          };
        },
      },
      contextFor: () => ({
        ...latestSessionInputs.current.readContext(),
        // The editor's selection the text is about, so "this" in it names
        // what was selected.
        selection: sessionEditor.api.editor.navigation.get().selection,
      }),
      restoreDraft: (text) => {
        if (composer === null) return;
        composer.setText(composer.getText() || text);
      },
      sends: {
        onRequested: ({ messageId }) => {
          if (ended || session === undefined) return;
          const latest = latestSessionInputs.current;
          if (
            sessionConversationId !== undefined &&
            latest.currentNetId === sessionNetId &&
            latest.baseConstructionConversationId === sessionConversationId
          ) {
            latestPointer.current?.start(sessionConversationId);
          }
          const snapshot = session.committed.getSnapshot();
          const known =
            snapshot.messages !== undefined || snapshot.phase === "absent";
          setHighlightDismissal({
            sessionKey,
            // The latest turn the user saw when they sent the message, or,
            // while the history is being read, of the first read.
            ...(known
              ? {
                  turn: {
                    id: latestLedgerTurnId({
                      messages: snapshot.messages ?? [],
                    }),
                  },
                }
              : {}),
            messageId,
          });
        },
        onAdmitted: ({ messageId, submissionId }) => {
          if (ended) return;
          setHighlightDismissal((dismissed) =>
            dismissed?.sessionKey === sessionKey &&
            dismissed.messageId === messageId
              ? { ...dismissed, submissionId }
              : dismissed,
          );
        },
      },
      report: (error) => report("session", error),
    }).then(
      (openedSession) => {
        if (ended) {
          openedSession.end();
          return;
        }
        session = openedSession;
        hostTools = createSessionHostTools({
          handle: document.handle,
          readTitle: document.readTitle,
          committed: openedSession.committed,
        });
        setOpened({
          key: sessionKey,
          session: openedSession,
          binding,
          document,
          editorCalls,
          hostTools,
          panel: {
            source: openedSession.source,
            ownCalls: openedSession.ownCalls,
            experiments: editorCalls.experiments,
            send: openedSession.send,
            registerComposer: (handle) => {
              if (!ended) composer = handle;
              return () => {
                if (composer === handle) composer = null;
              };
            },
          },
        });
      },
      (error: unknown) => {
        if (!ended) report("session-open", error);
      },
    );

    return () => {
      ended = true;
      composer = null;
      session?.end();
      hostTools?.dispose();
      editorCalls.dispose();
    };
  }, [sessionKey, latestSessionInputs, latestPointer]);

  const mediationHistory = useVoiceMediationHistory(conversationId);
  const mapVoiceMessages = useSyncExternalStore(
    mediationHistory?.subscribe ?? subscribeToNothing,
    mediationHistory?.getSnapshot ?? readNothing,
    mediationHistory?.getSnapshot ?? readNothing,
  );
  useLayoutEffect(() => {
    mediationHistory?.sync(conversation);
  }, [mediationHistory, conversation]);
  const historyError = committed?.error;
  useEffect(() => {
    if (historyError === undefined) return;
    reportBrunchFailure("history", historyError, {
      phase: historyPhase ?? "unknown",
    });
  }, [historyError, historyPhase, reportBrunchFailure]);

  const sessionOwner =
    current === null
      ? undefined
      : hostTurnOwnerOf(
          { actorKey, legacyActorHeader, chatEndpoint },
          current.binding.conversationId,
        );
  // The tool carries its card's component type: a new tool remounts every
  // draft card, and one remounted while it prepares its draft shows the draft
  // as another editor's.
  const draftInteractiveTool = useMemo(() => {
    if (current === null || sessionOwner === undefined) return undefined;
    const { session, document } = current;
    return createBrunchDraftExperimentInteractiveTool({
      browserCalls: { claim: session.claim },
      readTitle: document.readTitle,
      handle: document.handle,
      owner: sessionOwner,
      // The session's own committed history, never another read of Flue's.
      readDraftAuthority: async (toolCallId) => {
        const { messages } = session.committed.getSnapshot();
        if (messages === undefined) {
          throw new Error(
            "The draft's conversation history has not been read yet.",
          );
        }
        return resolveDraftAuthorityFromHistory({ messages }, toolCallId);
      },
    });
  }, [current, sessionOwner]);
  const ledgerMessages = conversation?.messages;
  const ledgerHistory = useMemo(
    () =>
      ledgerMessages === undefined
        ? undefined
        : foldLedgerHistory(ledgerMessages),
    [ledgerMessages],
  );
  const ledger = ledgerHistory?.ledger;
  const recordAddresses = useMemo(
    () => ledger && shownLedgerAddresses(projectLedger(ledger), true),
    [ledger],
  );
  // `BrunchProvider` publishes this from a layout effect when it changes, which
  // renders the whole panel again with it.
  const assistant = useMemo((): BrunchPanelConfig | null => {
    if (current === null || sessionOwner === undefined) {
      return null;
    }
    const { session, hostTools: sessionHostTools, panel } = current;
    const sessionConversationId = current.binding.conversationId;
    const activityIdentities =
      historyPhase === "absent" ? [] : ledgerHistory?.activityIdentities;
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
      additionalTab: {
        label: "Ledger",
        activityIdentities,
        ...(recordAddresses === undefined ? {} : { recordAddresses }),
        content: (
          <LedgerTab
            owner={sessionOwner}
            history={ledgerHistory ?? emptyLedgerHistory}
            highlightChanges={highlightChanges}
            versionLoaded={versionLoad !== undefined}
          />
        ),
      },
      primaryLabel: "Chat",
      starterChips,
      ...(lookupEntities === undefined ? {} : { lookupEntities }),
      mapMessagesForDisplay: (messages: PetrinautAiMessage[]) => {
        const shown = showLedgerComments(messages);
        const withNotes = withInterviewBudgetLevelChanges(
          shown,
          interviewBudgetLevelChanges,
          sessionConversationId,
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
        const owner = hostTurnOwnerOf(
          { actorKey, legacyActorHeader, chatEndpoint },
          context.conversationId,
        );
        return (
          <>
            <WithBrunchEditorApi>
              {(api) => (
                <>
                  <LedgerCommentsBar
                    context={context}
                    owner={owner}
                    send={session.send}
                    net={api.document.net}
                  />
                  <BrunchExperimentFollowUp
                    context={context}
                    owner={owner}
                    send={session.send}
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
      conversationId: sessionConversationId,
      canClearMessages: true,
      // The tools the session's editor runs, for the chat to show or hide.
      automaticTools: [
        ...sessionHostTools.current().tools,
        ...(hostTools ?? []),
        ...(hostSaveTool === undefined ? [] : [hostSaveTool]),
      ],
      interactiveTools: [
        ...mutationApprovalTools,
        ...(draftInteractiveTool ? [draftInteractiveTool] : []),
      ],
      session: panel,
      onClearMessages: () => {
        const currentPointer = latestPointer.current;
        if (currentNetId === null || currentPointer === null) return;
        conversationWords.clear();
        const initialId = ordinaryConstructionConversationIdFrom(currentNetId);
        const nextId = `${initialId}:${crypto.randomUUID()}`;
        currentPointer.replace(nextId);
        setFreshConversationIds((ids) => ({
          ...ids,
          [currentNetId]: nextId,
        }));
      },
    };
  }, [
    actorKey,
    chatEndpoint,
    conversationWords,
    current,
    currentNetId,
    draftInteractiveTool,
    highlightChanges,
    highlightCode,
    historyPhase,
    hostSaveTool,
    hostTools,
    interviewBudgetEnabled,
    interviewBudgetLevel,
    interviewBudgetLevelChanges,
    interviewClosing,
    interviewRepliesAsked,
    latestPointer,
    ledgerHistory,
    legacyActorHeader,
    lookupEntities,
    mapVoiceMessages,
    mutationApprovalTools,
    recordAddresses,
    sessionOwner,
    setInterviewBudgetLevel,
    starterChips,
    versionLoad,
    wordsActive,
  ]);

  return {
    assistant,
    // Voice is suspended: Brunch offers none and checks for none.
    openAIVoiceConfig: null,
    holdsFor,
  };
};
