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
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";

import {
  useAssistantPanel,
  useStore,
  useStoreSelector,
} from "@hashintel/petrinaut/ui/plugin";

import { ConversationRuntimeProvider } from "../conversation-runtime";
import { netElementReferences } from "../references/net-element-references";
import {
  AiAssistantContents,
  getTranscriptLabel,
} from "./ai-assistant-panel/ai-assistant-contents";
import { selectPromptChips } from "./ai-assistant-panel/ai-assistant-contents/select-prompt-chips";
import { MarkdownErrorTrackerContext } from "./ai-assistant-panel/ai-assistant-contents/shared/load-once";
import { preloadMarkdown } from "./ai-assistant-panel/ai-assistant-contents/shared/markdown";
import { MarkdownCodeHighlightingContext } from "./ai-assistant-panel/ai-assistant-contents/shared/markdown-code-block";
import { useBrunchThreadRuntime } from "./ai-assistant-panel/brunch-thread-runtime";
import {
  AiAssistantEditorApiContext,
  type AiAssistantEditorApi,
} from "./ai-assistant-panel/editor-api";
import {
  usePanelConversation,
  type ComposerHandle,
} from "./ai-assistant-panel/use-panel-conversation";
import { LocalToolCallAuthorityContext } from "./local-tool-call-authority";
import { suggestionOf } from "./prompt-chips";
import { VoiceSessionProvider } from "./voice-session/provider";

import type { PetrinautAiInteractiveTool } from "./ai-interactive-tool";
import type { PetrinautAiAssistant } from "./petrinaut";

export type {
  PetrinautAiMessage,
  PetrinautAiMessageMetadata,
  PetrinautAiTransport,
} from "./ai-assistant-panel/types";
// Owned helpers Brunch's tools use beside the chat, which imports them too.
export { ExperimentExecutionCard } from "./ai-assistant-panel/ai-assistant-contents/experiment-execution-card";
export { executePetrinautAiMutation } from "./ai-assistant-panel/apply-petrinaut-ai-mutation";
export {
  applyPetrinautAiCommand,
  executeSetNetTitle,
} from "./ai-assistant-panel/editor-commands";
export {
  addMappedToolOutput,
  getVoiceToolCallIds,
  safelyAddToolOutput,
} from "./ai-assistant-panel/use-panel-conversation";

const noInteractiveTools: readonly PetrinautAiInteractiveTool[] = [];

interface AiAssistantPanelProps {
  aiAssistant: PetrinautAiAssistant;
  /** The Brunch plugin's `api`: the chat's only way into the editor. */
  api: AiAssistantEditorApi;
  /** Text from the empty-net prompt, sent as a typed message. */
  initialMessage?: string | null;
  onInitialMessageConsumed?: () => void;
}

/**
 * Gives the bridge, which runs above the provider, the composer's text. It
 * binds for the provider's whole life, so a write is dropped only before the
 * provider's first commit or after it unmounts.
 */
const ComposerHandleBinder = ({ ref }: { ref: Ref<ComposerHandle> }) => {
  const aui = useAui();
  useImperativeHandle(
    ref,
    () => ({
      getText: () => aui.composer().getState().text,
      setText: (text) => aui.composer().setText(text),
    }),
    [aui],
  );
  return null;
};

const ConversationAiAssistantPanel = ({
  aiAssistant,
  api,
  initialMessage,
  onInitialMessageConsumed,
}: AiAssistantPanelProps) => {
  // The panel opts out of the React Compiler until the conversation model
  // replaces its controller.
  "use no memo";

  // The panel owns open state. Voice runs inside the open panel; the plugin
  // panel has no compact dock (FE-2046).
  const { isOpen: isAiAssistantOpen } = useAssistantPanel();
  const { source, composerHandleRef, panel } = usePanelConversation({
    aiAssistant,
    api,
    initialMessage,
    onInitialMessageConsumed,
    isOpen: isAiAssistantOpen,
  });
  const { messages, status, inputMode: interactionMode } = panel;

  // Replies need Streamdown, which loads on demand: start it when the panel
  // first opens, not while the editor keeps it closed. It loads once a page;
  // a failure reaches the host's tracker.
  useEffect(() => {
    if (isAiAssistantOpen) {
      void preloadMarkdown(api.errors);
    }
  }, [isAiAssistantOpen, api.errors]);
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
  const [hostAttentionCount, setHostAttentionCount] = useState(0);
  const [primaryAttention, setPrimaryAttention] = useState(false);
  const [attentionAnnouncement, setAttentionAnnouncement] = useState("");
  const seenHostActivityRef = useRef<Set<string> | undefined>(undefined);
  const conversationWasBusyRef = useRef(false);
  const hostActivityIdentities = aiAssistant.additionalTab?.activityIdentities;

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
    if (additions === 0 || (isAiAssistantOpen && hostTabSelected)) {
      return;
    }
    const nextAttentionCount = hostAttentionCount + additions;
    setHostAttentionCount(nextAttentionCount);
    setAttentionAnnouncement(
      `${nextAttentionCount} unseen ${aiAssistant.additionalTab?.label ?? "tab"} update${nextAttentionCount === 1 ? "" : "s"}`,
    );
  }, [
    aiAssistant.additionalTab?.label,
    hostActivityIdentities,
    hostAttentionCount,
    hostTabSelected,
    isAiAssistantOpen,
  ]);

  // The tab in view, or null while the panel is closed.
  const viewedTab = !isAiAssistantOpen
    ? null
    : hostTabSelected
      ? "host"
      : "primary";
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
    const isBusy = status === "submitted" || status === "streaming";
    if (
      conversationWasBusyRef.current &&
      !isBusy &&
      isAiAssistantOpen &&
      hostTabSelected
    ) {
      setPrimaryAttention(true);
      setAttentionAnnouncement(
        `${getTranscriptLabel(aiAssistant.primaryLabel, interactionMode)} needs your attention`,
      );
    }
    conversationWasBusyRef.current = isBusy;
  }, [
    aiAssistant.primaryLabel,
    hostTabSelected,
    interactionMode,
    isAiAssistantOpen,
    status,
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
    starterChips: aiAssistant.starterChips,
  });
  const suggestions = useMemo(
    () => promptChips.map(suggestionOf),
    [promptChips],
  );

  // The thread converts a finished message again when this set changes, so it
  // changes only with the tools: not on a keystroke or a streamed chunk.
  const { automaticTools } = aiAssistant;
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
    interactiveTools: aiAssistant.interactiveTools ?? noInteractiveTools,
    hiddenToolNames: hiddenAutomaticToolNames,
    onInteractiveToolSubmit: panel.onInteractiveToolSubmit,
  });

  // The composer's Send and Stop, a prompt chip and Retry go through the
  // conversation runtime; every other send goes to the controller directly.
  const contents = (
    <AiAssistantContents
      additionalTab={aiAssistant.additionalTab}
      headerActions={aiAssistant.headerActions}
      actionsInputMode={aiAssistant.actionsInputMode}
      attentionAnnouncement={attentionAnnouncement}
      clearMessagesDisabled={
        panel.voiceActive || aiAssistant.canClearMessages === false
      }
      composerFocusRequest={panel.composerFocusRequest}
      sendCount={panel.sendCount}
      composerControl={panel.composerControl}
      composerStatus={panel.composerStatus}
      experimentStates={panel.experimentStates}
      hostExperimentRunning={panel.hostExperimentRunning}
      onCancelExperiment={panel.onCancelExperiment}
      interactiveTools={aiAssistant.interactiveTools}
      isOpen={isAiAssistantOpen}
      hostAttentionCount={hostAttentionCount}
      hostTabSelected={hostTabSelected}
      messages={panel.displayMessages}
      renderSystemMessage={aiAssistant.renderSystemMessage}
      onClearMessages={panel.onClearMessages}
      onHostTabSelectedChange={setHostTabSelected}
      onSelectToolTarget={revealInEditor}
      onSendAnswer={(answer) => {
        panel.submitUserText(answer, "message");
      }}
      primaryAttention={primaryAttention}
      primaryLabel={aiAssistant.primaryLabel}
      status={status}
      stopped={panel.stopped}
      typedTextAnswersTool={panel.typedTextAnswersTool}
      resolveToolPresentation={aiAssistant.resolveToolPresentation}
      workingLabel={aiAssistant.workingLabel}
      netElements={netElements}
      lookupEntities={aiAssistant.lookupEntities}
      requestDraftReadings={aiAssistant.requestDraftReadings}
    />
  );
  return (
    <LocalToolCallAuthorityContext
      value={{
        deliveredHere: panel.deliveredHere,
        deliveries: panel.toolCallDeliveries,
      }}
    >
      <ConversationRuntimeProvider
        source={source}
        // Retry sends the answer's prompt as a new message and keeps the draft.
        resendPrompt={({ text }) => {
          panel.submitUserText(text, "message", true);
        }}
        suggestions={suggestions}
        {...threadRuntime}
      >
        <ComposerHandleBinder ref={composerHandleRef} />
        <MarkdownErrorTrackerContext value={api.errors}>
          <MarkdownCodeHighlightingContext
            value={aiAssistant.highlightCode ?? false}
          >
            {contents}
          </MarkdownCodeHighlightingContext>
        </MarkdownErrorTrackerContext>
      </ConversationRuntimeProvider>
    </LocalToolCallAuthorityContext>
  );
};

/**
 * Brunch's chat, for the Brunch plugin's `assistant.content`. Replaces every
 * conversation-owned hook and callback together when identity changes; the
 * Voice session store and the plugin `api` outlive that remount.
 */
export const AiAssistantPanel = (props: AiAssistantPanelProps) => (
  <AiAssistantEditorApiContext value={props.api}>
    <VoiceSessionProvider>
      <ConversationAiAssistantPanel
        key={props.aiAssistant.conversationId ?? "generated-conversation"}
        {...props}
      />
    </VoiceSessionProvider>
  </AiAssistantEditorApiContext>
);
