/**
 * Brunch's chat, copied from Petrinaut's built-in assistant panel and drawn
 * as the Brunch plugin's `assistant.content`: the transcript, composer, tools
 * and Voice. It reaches the editor only through the plugin `api` it is given
 * and the assistant panel's `useAssistantPanel` and `AssistantPanelTitle`.
 *
 * @layerRoot website.plugins.brunch-chat
 * @role Brunch's chat: transcript, composer, tools and Voice, through the plugin `api`
 */

import { useAui } from "@assistant-ui/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  useAssistantPanel,
  useStore,
  useStoreSelector,
} from "@hashintel/petrinaut/ui/plugin";

import { netElementReferences } from "../../hosts/petrinaut/net-element-references";
import { LocalToolCallAuthorityContext } from "../cards/local-tool-call-authority";
import { preloadMarkdown } from "../chat/markdown";
import { LedgerRecordLinksContext } from "../chat/markdown/ledger-record-link";
import { MarkdownErrorTrackerContext } from "../chat/markdown/load-once";
import { MarkdownCodeHighlightingContext } from "../chat/markdown/markdown-code-block";
import { suggestionOf } from "../chat/prompt-chips";
import { EditorApiContext } from "../editor-api";
import { ThreadRuntimeProvider } from "../thread-runtime";
import { useBrunchThreadRuntime } from "./brunch-thread-runtime";
import { PanelContents, getTranscriptLabel } from "./panel-contents";
import { selectPromptChips } from "./select-prompt-chips";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  PetrinautAiComposerControlContext,
  PetrinautAiComposerStatus,
} from "../../hosts/petrinaut/composer-control";
import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type {
  ThreadSource,
  ViewMessage,
  ViewMessagePart,
  ViewUserPart,
} from "../../thread/view";
import type { PetrinautAiInteractiveTool } from "../../tools/ai-interactive-tool";
import type { LedgerCitation } from "../chat/markdown/ledger-record-link";
import type { BrunchPanelConfig, BrunchPanelSession } from "./petrinaut";

const noInteractiveTools: readonly PetrinautAiInteractiveTool[] = [];

interface BrunchPanelProps {
  config: BrunchPanelConfig;
  /** The Brunch plugin's `api`: the chat's only way into the editor. */
  api: BrunchEditorApi;
  /** Text from the empty-net prompt, sent as a typed message. */
  initialMessage?: string | null;
  onInitialMessageConsumed?: () => void;
}

/** Each view message as the chat's controls read it, kept while the view keeps the message. */
const chatMessages = new WeakMap<ViewMessage, PetrinautAiMessage>();
/** The view message each of those was made from. */
const viewMessagesOfChat = new WeakMap<PetrinautAiMessage, ViewMessage>();

/**
 * A view message as an AI SDK message: a stopped or failed reply says so in
 * its metadata, as the controls and the Ledger read it.
 */
const chatMessageOf = (message: ViewMessage): PetrinautAiMessage => {
  const cached = chatMessages.get(message);
  if (cached !== undefined) return cached;
  const ending =
    message.role === "assistant" && message.status.type === "incomplete"
      ? message.status.reason === "cancelled"
        ? { stopped: true }
        : { failed: true }
      : undefined;
  const metadata =
    ending === undefined
      ? message.metadata
      : { ...message.metadata, ...ending };
  const chatMessage: PetrinautAiMessage = {
    id: message.id,
    role: message.role,
    parts: [...message.parts],
    ...(metadata === undefined ? {} : { metadata }),
  };
  chatMessages.set(message, chatMessage);
  viewMessagesOfChat.set(chatMessage, message);
  return chatMessage;
};

/** Each view's messages, kept while the view keeps its messages. */
const chatMessageLists = new WeakMap<
  readonly ViewMessage[],
  PetrinautAiMessage[]
>();
const chatMessagesOf = (messages: readonly ViewMessage[]) => {
  const cached = chatMessageLists.get(messages);
  if (cached !== undefined) return cached;
  const list = messages.map(chatMessageOf);
  chatMessageLists.set(messages, list);
  return list;
};

/** The parts a user message may carry in the view. */
const isUserPart = (part: ViewMessagePart): part is ViewUserPart =>
  part.type === "text" || part.type === "file" || part.type.startsWith("data-");

/** Each message of the host's display as the thread draws it, with the view message it stands for. */
const shownMessages = new WeakMap<
  PetrinautAiMessage,
  { readonly from: ViewMessage | undefined; readonly shown: ViewMessage }
>();

/**
 * A message of the host's display (`mapMessagesForDisplay`) as the thread
 * draws it. One the display left alone is the view's own message. One it
 * changed shows the display's parts and metadata with the view message's send
 * state or ending, under the same id. One it added, such as a note or a
 * spoken line, is shown finished: it is never the session's reply. Each keeps
 * its object while the display keeps its message and the view keeps the
 * message it stands for.
 */
const shownMessageOf = (
  message: PetrinautAiMessage,
  viewMessagesById: ReadonlyMap<string, ViewMessage>,
): ViewMessage => {
  const own = viewMessagesOfChat.get(message);
  if (own !== undefined) return own;
  const from = viewMessagesById.get(message.id);
  const cached = shownMessages.get(message);
  if (cached !== undefined && cached.from === from) return cached.shown;
  const {
    stopped: _stopped,
    failed: _failed,
    ...metadata
  } = message.metadata ?? {};
  const base = {
    id: message.id,
    ...(message.metadata === undefined ? {} : { metadata }),
  };
  const shown: ViewMessage =
    message.role === "system"
      ? { ...base, role: "system", parts: message.parts }
      : message.role === "user"
        ? {
            ...base,
            role: "user",
            parts: message.parts.filter(isUserPart),
            ...(from?.role === "user" && from.sendState !== undefined
              ? { sendState: from.sendState }
              : {}),
          }
        : {
            ...base,
            role: "assistant",
            parts: message.parts,
            status:
              from?.role === "assistant" ? from.status : { type: "complete" },
          };
  shownMessages.set(message, { from, shown });
  return shown;
};

/** The host's display of the view's messages as the thread draws them. */
const shownMessagesOf = (
  display: readonly PetrinautAiMessage[],
  viewMessages: readonly ViewMessage[],
): readonly ViewMessage[] => {
  const viewMessagesById = new Map(
    viewMessages.map((message) => [message.id, message]),
  );
  const shown = display.map((message) =>
    shownMessageOf(message, viewMessagesById),
  );
  return shown.length === viewMessages.length &&
    shown.every((message, index) => message === viewMessages[index])
    ? viewMessages
    : shown;
};

/**
 * Gives the session, which runs above the provider, the composer's text, for
 * as long as the provider and the session both last.
 */
const ComposerHandleBinder = ({ session }: { session: BrunchPanelSession }) => {
  const aui = useAui();
  useEffect(
    () =>
      session.registerComposer({
        getText: () => aui.composer().getState().text,
        setText: (text) => aui.composer().setText(text),
      }),
    [aui, session],
  );
  return null;
};

const ConversationBrunchPanel = ({
  config,
  api,
  initialMessage,
  onInitialMessageConsumed,
}: BrunchPanelProps) => {
  // The panel owns open state. The plugin panel has no compact dock (FE-2046).
  const { isOpen: isPanelOpen } = useAssistantPanel();
  const { session } = config;
  const { source } = session;
  const view = useSyncExternalStore(source.subscribe, source.getView);
  const messages = chatMessagesOf(view.messages);
  const { mapMessagesForDisplay } = config;
  // The panel renders on every net edit; the host maps the whole transcript
  // again only when the messages or its mapping change.
  const displayMessages = useMemo(
    () => mapMessagesForDisplay?.(messages) ?? messages,
    [mapMessagesForDisplay, messages],
  );
  // The thread draws the host's display of the session's messages; the
  // session's own view stays what the controls, the Ledger and the server see.
  // A display that differs from the view is a new array each time it is made,
  // and the thread runtime converts the whole transcript for a new array.
  const threadMessages = useMemo(
    () => shownMessagesOf(displayMessages, view.messages),
    [displayMessages, view.messages],
  );
  const status: PetrinautAiComposerStatus = view.isRunning
    ? "streaming"
    : "ready";
  const lastReply = messages.findLast(
    (message) => message.role === "assistant",
  );
  const stopped =
    !view.isRunning &&
    lastReply !== undefined &&
    lastReply === messages.at(-1) &&
    lastReply.metadata?.stopped === true;
  // Typed text is the only input while Voice is suspended.
  const interactionMode = "text";
  const experimentStates = useSyncExternalStore(
    session.experiments.subscribe,
    session.experiments.getSnapshot,
  );
  const ownCalls = useSyncExternalStore(
    session.ownCalls.subscribe,
    session.ownCalls.getSnapshot,
  );
  // Every draft card reads this context: a new object draws them all again and
  // re-runs the effect in which an unclaimed one asks `deliveredHere`.
  const toolCallAuthority = useMemo(
    () => ({
      deliveredHere: (toolCallId: string) => ownCalls.has(toolCallId),
      deliveries: ownCalls.size,
    }),
    [ownCalls],
  );
  // How many sends this page's person made, so the thread follows each: the
  // composer's Send, a prompt chip and Retry go through the thread runtime's
  // source, the answer dock and the empty-net prompt send on it here, and
  // every one of them counts.
  const [sendCount, setSendCount] = useState(0);
  // Cached because the initial-message effect below depends on it; without a
  // cache that effect would run after every render.
  const countedSource = useMemo(
    (): ThreadSource => ({
      subscribe: source.subscribe,
      getView: source.getView,
      actions: {
        send: (message) => {
          setSendCount((count) => count + 1);
          source.actions.send(message);
        },
        stop: () => source.actions.stop(),
        respondToApproval: (response) =>
          source.actions.respondToApproval(response),
        retrySend: (messageId) => source.actions.retrySend(messageId),
        reconnect: () => source.actions.reconnect(),
        dismissNotice: () => source.actions.dismissNotice(),
      },
    }),
    [source],
  );
  const sendText = (text: string) => countedSource.actions.send({ text });
  // The empty-net prompt's text goes out once, as a typed message, while the
  // panel is open: the host clears it only after this render, so the same
  // text seen again is the one already sent.
  const sentInitialMessage = useRef<string | null>(null);
  useEffect(() => {
    const text = initialMessage?.trim();
    if (!text) {
      sentInitialMessage.current = null;
      return;
    }
    if (!isPanelOpen || sentInitialMessage.current === text) return;
    sentInitialMessage.current = text;
    onInitialMessageConsumed?.();
    countedSource.actions.send({ text });
  }, [countedSource, initialMessage, isPanelOpen, onInitialMessageConsumed]);
  // Host controls that run an experiment report it, so the composer waits.
  // The follow-up control reports from an effect that depends on this
  // callback, and each report and its cleanup set state here: a new callback
  // on each render would unregister and register a running experiment forever.
  const [experimentReports, setExperimentReports] = useState<
    ReadonlySet<object>
  >(() => new Set());
  const reportExperimentRunning = useCallback((running: boolean) => {
    if (!running) return () => {};
    const report = {};
    setExperimentReports((reports) => new Set(reports).add(report));
    return () =>
      setExperimentReports((reports) => {
        const remaining = new Set(reports);
        remaining.delete(report);
        return remaining;
      });
  }, []);
  const composerContext: PetrinautAiComposerControlContext = {
    conversationId: config.conversationId ?? "",
    inputMode: interactionMode,
    messages,
    status,
    stopped,
    stop: async () => source.actions.stop(),
    // A host control's text goes out as a host turn of the session; the
    // session reads the editor's selection when it sends.
    submitText: async ({ id, text, ledgerComments }) => {
      const messageId = id ?? crypto.randomUUID();
      const outcome = await session.send({
        messageId,
        text,
        ...(ledgerComments === undefined ? {} : { ledgerComments }),
      });
      if (outcome !== "admitted") {
        throw new Error(`Brunch did not take the message: ${outcome}`);
      }
      return { kind: "message", messageId };
    },
    reportExperimentRunning,
  };
  const composerControl = config.renderComposerControl?.(composerContext);
  const composerStatus = config.renderComposerStatus?.(composerContext);

  // Replies need Streamdown, which loads on demand: start it when the panel
  // first opens, not while the editor keeps it closed. It loads once a page;
  // a failure reaches the host's tracker.
  useEffect(() => {
    if (isPanelOpen) {
      void preloadMarkdown(api.errors);
    }
  }, [isPanelOpen, api.errors]);
  const revealInEditor = (target: Parameters<typeof api.editor.reveal>[0]) =>
    api.editor.reveal(target);

  // The composer's `$` offers the net open now, read from the editor's own
  // store: a new list only when the net changes.
  const net = useStore(api.document.net);
  const netElements = useMemo(() => netElementReferences(net), [net]);
  const isNetEmpty = useStoreSelector(
    api.document.net,
    (net) => net.places.length === 0 && net.transitions.length === 0,
  );
  const [hostTabSelected, setHostTabSelected] = useState(false);
  const [citation, setCitation] = useState<LedgerCitation>();
  const recordAddresses = config.additionalTab?.recordAddresses;
  if (citation && !recordAddresses?.has(citation.address))
    setCitation(undefined);
  const recordLinks = useMemo(
    () =>
      recordAddresses && {
        addresses: recordAddresses,
        citation,
        // In one event, so the tab is visible when the Ledger scrolls in it.
        open: (address: string) => {
          setCitation({ address });
          setHostTabSelected(true);
        },
      },
    [recordAddresses, citation],
  );
  const [hostAttentionCount, setHostAttentionCount] = useState(0);
  const [primaryAttention, setPrimaryAttention] = useState(false);
  const [attentionAnnouncement, setAttentionAnnouncement] = useState("");
  const seenHostActivityRef = useRef<Set<string> | undefined>(undefined);
  const conversationWasBusyRef = useRef(false);
  const hostActivityIdentities = config.additionalTab?.activityIdentities;

  useEffect(() => {
    if (hostActivityIdentities === undefined) {
      return;
    }
    const currentIdentities = new Set(
      hostActivityIdentities.map(
        (identity) => `${typeof identity}:${String(identity)}`,
      ),
    );
    const previousIdentities = seenHostActivityRef.current;
    if (previousIdentities === undefined) {
      seenHostActivityRef.current = currentIdentities;
      return;
    }

    let additions = 0;
    for (const identity of currentIdentities) {
      if (!previousIdentities.has(identity)) {
        additions += 1;
        previousIdentities.add(identity);
      }
    }
    if (additions === 0 || (isPanelOpen && hostTabSelected)) {
      return;
    }
    const nextAttentionCount = hostAttentionCount + additions;
    setHostAttentionCount(nextAttentionCount);
    setAttentionAnnouncement(
      `${nextAttentionCount} unseen ${config.additionalTab?.label ?? "tab"} update${nextAttentionCount === 1 ? "" : "s"}`,
    );
  }, [
    config.additionalTab?.label,
    hostActivityIdentities,
    hostAttentionCount,
    hostTabSelected,
    isPanelOpen,
  ]);

  // The tab in view, or null while the panel is closed.
  const viewedTab = !isPanelOpen ? null : hostTabSelected ? "host" : "primary";
  // Bringing a tab into view clears its attention marker, once per change of
  // view. React documents this shape for state that follows a changed value:
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [lastViewedTab, setLastViewedTab] = useState(viewedTab);
  if (viewedTab !== lastViewedTab) {
    setLastViewedTab(viewedTab);
    if (viewedTab === "host") {
      setHostAttentionCount(0);
    } else if (viewedTab === "primary") {
      setPrimaryAttention(false);
    }
  }

  useEffect(() => {
    const isBusy = view.isRunning;
    if (
      conversationWasBusyRef.current &&
      !isBusy &&
      isPanelOpen &&
      hostTabSelected
    ) {
      setPrimaryAttention(true);
      setAttentionAnnouncement(
        `${getTranscriptLabel(config.primaryLabel, interactionMode)} needs your attention`,
      );
    }
    conversationWasBusyRef.current = isBusy;
  }, [
    config.primaryLabel,
    hostTabSelected,
    interactionMode,
    isPanelOpen,
    view.isRunning,
  ]);

  useEffect(() => {
    if (attentionAnnouncement.length === 0) {
      return;
    }
    const timeout = setTimeout(() => setAttentionAnnouncement(""), 0);
    return () => clearTimeout(timeout);
  }, [attentionAnnouncement]);

  // Host starters disappear after the first turn; model-review chips remain
  // available whenever the net has content.
  const hasConversation = messages.length > 0;

  const promptChips = selectPromptChips({
    hasConversation,
    isNetEmpty,
    starterChips: config.starterChips,
  });
  const suggestions = useMemo(
    () => promptChips.map(suggestionOf),
    [promptChips],
  );

  // The thread converts a finished message again when this set changes, so it
  // changes only with the tools: not on a keystroke or a streamed chunk.
  const { automaticTools } = config;
  const hiddenAutomaticToolNames = useMemo(
    () =>
      new Set(
        automaticTools
          ?.filter(({ visibility }) => visibility === "hidden")
          .map(({ toolName }) => toolName),
      ),
    [automaticTools],
  );
  const threadRuntime = useBrunchThreadRuntime({
    interactiveTools: config.interactiveTools ?? noInteractiveTools,
    hiddenToolNames: hiddenAutomaticToolNames,
  });

  // The composer's Send and Stop, a prompt chip and Retry go through the
  // thread runtime; the answer dock and the empty-net prompt send here, on
  // the same source.
  const contents = (
    <PanelContents
      additionalTab={config.additionalTab}
      headerActions={config.headerActions}
      actionsInputMode={config.actionsInputMode}
      attentionAnnouncement={attentionAnnouncement}
      clearMessagesDisabled={config.canClearMessages === false}
      sendCount={sendCount}
      composerControl={composerControl}
      composerStatus={composerStatus}
      experimentStates={experimentStates}
      hostExperimentRunning={experimentReports.size > 0}
      onCancelExperiment={session.experiments.cancel}
      interactiveTools={config.interactiveTools}
      isOpen={isPanelOpen}
      hostAttentionCount={hostAttentionCount}
      hostTabSelected={hostTabSelected}
      messages={displayMessages}
      renderSystemMessage={config.renderSystemMessage}
      onClearMessages={config.onClearMessages}
      onHostTabSelectedChange={setHostTabSelected}
      onSelectToolTarget={revealInEditor}
      onSendAnswer={sendText}
      primaryAttention={primaryAttention}
      primaryLabel={config.primaryLabel}
      status={status}
      stopped={stopped}
      resolveToolPresentation={config.resolveToolPresentation}
      workingLabel={config.workingLabel}
      netElements={netElements}
      lookupEntities={config.lookupEntities}
    />
  );
  return (
    <LocalToolCallAuthorityContext value={toolCallAuthority}>
      <ThreadRuntimeProvider
        source={countedSource}
        messages={threadMessages}
        // Retry of a failed answer sends its prompt as a new message and keeps
        // the draft; an unconfirmed send retries itself under its own id.
        resendPrompt={({ text }) => sendText(text)}
        suggestions={suggestions}
        {...threadRuntime}
      >
        <ComposerHandleBinder session={session} />
        <MarkdownErrorTrackerContext value={api.errors}>
          <MarkdownCodeHighlightingContext
            value={config.highlightCode ?? false}
          >
            <LedgerRecordLinksContext value={recordLinks}>
              {contents}
            </LedgerRecordLinksContext>
          </MarkdownCodeHighlightingContext>
        </MarkdownErrorTrackerContext>
      </ThreadRuntimeProvider>
    </LocalToolCallAuthorityContext>
  );
};

/**
 * Brunch's chat, for the Brunch plugin's `assistant.content`. Replaces every
 * conversation-owned hook and callback together when identity changes; the
 * plugin `api` outlives that remount.
 */
export const BrunchPanel = (props: BrunchPanelProps) => (
  <EditorApiContext value={props.api}>
    <ConversationBrunchPanel
      key={props.config.conversationId ?? "generated-conversation"}
      {...props}
    />
  </EditorApiContext>
);
