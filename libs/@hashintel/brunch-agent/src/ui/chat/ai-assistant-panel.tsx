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
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  useAssistantPanel,
  useStoreSelector,
} from "@hashintel/petrinaut/ui/plugin";

import { withoutBrowserResultMetadata } from "../../client-tools/browser-tool-result";
import { ConversationRuntimeProvider } from "../conversation-runtime";
import {
  AiAssistantContents,
  getTranscriptLabel,
} from "./ai-assistant-panel/ai-assistant-contents";
import { selectPromptChips } from "./ai-assistant-panel/ai-assistant-contents/select-prompt-chips";
import {
  AiAssistantEditorApiContext,
  type AiAssistantEditorApi,
} from "./ai-assistant-panel/editor-api";
import { usePanelConversation } from "./ai-assistant-panel/use-panel-conversation";
import { LocalToolCallAuthorityContext } from "./local-tool-call-authority";
import { VoiceSessionProvider } from "./voice-session/provider";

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

interface AiAssistantPanelProps {
  aiAssistant: PetrinautAiAssistant;
  /** The Brunch plugin's `api`: the chat's only way into the editor. */
  api: AiAssistantEditorApi;
  /** Text from the empty-net prompt, sent as a typed message. */
  initialMessage?: string | null;
  onInitialMessageConsumed?: () => void;
}

/**
 * Hands its children the conversation runtime's Send and Stop, which reach the
 * source's `send` and `stop` in the caller's tick. Stop is only offered while
 * the view's `mayStop` holds, since `cancelRun` throws without it.
 */
const WithRuntimeSendAndStop = ({
  children,
}: {
  children: (runtime: {
    send: (text: string) => void;
    stop: () => void;
  }) => ReactNode;
}) => {
  const aui = useAui();
  return children({
    send: (text) => {
      aui.thread().append(text);
    },
    stop: () => {
      aui.thread().cancelRun();
    },
  });
};

const ConversationAiAssistantPanel = ({
  aiAssistant,
  api,
  initialMessage,
  onInitialMessageConsumed,
}: AiAssistantPanelProps) => {
  // Kept out of the React Compiler, as before its controller moved into
  // `usePanelConversation`: compiling the panel is FE-2029's change, not this
  // extraction's.
  "use no memo";

  // The panel owns open state. Voice runs inside the open panel; the plugin
  // panel has no compact dock (FE-2046).
  const { isOpen: isAiAssistantOpen } = useAssistantPanel();
  const { source, panel } = usePanelConversation({
    aiAssistant,
    api,
    initialMessage,
    onInitialMessageConsumed,
    isOpen: isAiAssistantOpen,
  });
  const { messages, status, inputMode: interactionMode } = panel;
  const revealInEditor = (target: Parameters<typeof api.editor.reveal>[0]) =>
    api.editor.reveal(target);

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

  const hiddenAutomaticToolNames = new Set(
    aiAssistant.automaticTools
      ?.filter(({ visibility }) => visibility === "hidden")
      .map(({ toolName }) => toolName),
  );

  // The typed composer's Send and Stop go through the conversation runtime;
  // every other send (offered answers, chips, retries, Ledger comments, Voice,
  // the initial message) stays a host path for now.
  const renderContents = (runtime: {
    send: (text: string) => void;
    stop: () => void;
  }) => (
    <AiAssistantContents
      additionalTab={aiAssistant.additionalTab}
      headerActions={aiAssistant.headerActions}
      actionsInputMode={aiAssistant.actionsInputMode}
      attentionAnnouncement={attentionAnnouncement}
      clearMessagesDisabled={
        panel.voiceActive || aiAssistant.canClearMessages === false
      }
      composerFocusRequest={panel.composerFocusRequest}
      composerControl={panel.composerControl}
      composerStatus={panel.composerStatus}
      error={panel.error}
      experimentStates={panel.experimentStates}
      hostExperimentRunning={panel.hostExperimentRunning}
      onCancelExperiment={panel.onCancelExperiment}
      input={panel.input}
      inputMode={interactionMode}
      interactiveTools={aiAssistant.interactiveTools}
      isOpen={isAiAssistantOpen}
      hostAttentionCount={hostAttentionCount}
      hostTabSelected={hostTabSelected}
      hiddenToolNames={hiddenAutomaticToolNames}
      // The contents read tool outputs whole, so a browser result's metadata,
      // kept beside its output for the conversation runtime, is left out here.
      messages={withoutBrowserResultMetadata(panel.displayMessages)}
      noReply={panel.noReply}
      renderSystemMessage={aiAssistant.renderSystemMessage}
      onClearMessages={panel.onClearMessages}
      onInputChange={panel.onInputChange}
      onInputModeChange={panel.onInputModeChange}
      onInteractiveToolSubmit={panel.onInteractiveToolSubmit}
      onHostTabSelectedChange={setHostTabSelected}
      onSelectToolTarget={revealInEditor}
      onSendPrompt={(prompt) => {
        panel.submitUserText(prompt, "message");
      }}
      onSendAnswer={(answer) => {
        panel.submitUserText(answer, "message");
      }}
      onRetryPrompt={(prompt) => {
        panel.submitUserText(prompt, "message", true);
      }}
      onStop={() => {
        // Through the runtime to `stopComposer`, which flags the deliberate
        // stop, then aborts. The actual settling of the partial transcript and
        // the "Response stopped" note happen in `onFinish`, once the SDK has
        // fully unwound the stream — finalizing here would race the chunks the
        // SDK is still flushing.
        runtime.stop();
      }}
      onSubmit={() => {
        runtime.send(panel.input);
      }}
      promptChips={promptChips}
      primaryAttention={primaryAttention}
      primaryLabel={aiAssistant.primaryLabel}
      status={status}
      stopped={panel.stopped}
      voiceHandoffPending={panel.voiceHandoffPending}
      voiceMode={panel.voiceMode}
      voiceModeAvailable={aiAssistant.renderVoiceMode !== undefined}
      resolveToolPresentation={aiAssistant.resolveToolPresentation}
      workingLabel={aiAssistant.workingLabel}
    />
  );
  return (
    <LocalToolCallAuthorityContext
      value={{
        deliveredHere: panel.deliveredHere,
        deliveries: panel.toolCallDeliveries,
      }}
    >
      <ConversationRuntimeProvider source={source}>
        <WithRuntimeSendAndStop>{renderContents}</WithRuntimeSendAndStop>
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
