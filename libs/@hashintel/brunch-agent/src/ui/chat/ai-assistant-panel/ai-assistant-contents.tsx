import {
  AuiIf,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";
import { AssistantPanelTitle } from "@hashintel/petrinaut/ui/plugin";

import {
  latestReplyOf,
  useConversationExtras,
  type ConversationExtras,
} from "../../conversation-runtime";
import { Composer } from "../composer";
import { PromptChips } from "../prompt-chips";
import { Thread } from "../thread";
import { useAnswerDock } from "./ai-assistant-contents/answer-dock";
import { BrunchResponseStatus } from "./ai-assistant-contents/brunch-response-status";
import {
  BrunchTranscriptHost,
  BrunchTranscriptPiece,
} from "./ai-assistant-contents/brunch-transcript";
import { ChatTabMark } from "./ai-assistant-contents/chat-tab-mark";
import { ComposerSelection } from "./ai-assistant-contents/composer-selection";
import {
  ExperimentCardsContext,
  type AiExperimentState,
} from "./ai-assistant-contents/experiment-card";
import { aiFooterMinHeight } from "./ai-assistant-contents/footer-height";
import { HorizontalTabsHeader } from "./ai-assistant-contents/horizontal-tabs-container";
import { errorNotification } from "./ai-assistant-contents/shared/error-notification";
import {
  ToolCallRow,
  ToolCallRowSettingsContext,
} from "./ai-assistant-contents/tool-call-row";
import { useAiAssistantEditorApi } from "./editor-api";
import { InteractiveToolsContext } from "./interactive-tools/toolkit";

import type { PetrinautAiInputMode } from "../ai-assistant-composer-control";
import type { PetrinautAiInteractiveTool } from "../ai-interactive-tool";
import type { ComposerFieldHandle } from "../composer/rich-text-field";
import type { PetrinautAiAssistant } from "../petrinaut";
import type { OnInteractiveToolSubmit } from "./ai-assistant-contents/tool-call-words";
import type { AiToolTarget } from "./tool-summaries";
import type { PetrinautAiMessage } from "./types";
import type { TriggerAdapter } from "@assistant-ui/react";
import type { ChatStatus } from "ai";

export type { OnInteractiveToolSubmit };

const EMPTY_INTERACTIVE_TOOLS: readonly PetrinautAiInteractiveTool[] = [];

export type AiAssistantContentsProps = Pick<
  PetrinautAiAssistant,
  "lookupEntities" | "requestDraftReadings"
> & {
  /** The composer's `$`: the net's named elements. */
  netElements?: TriggerAdapter;
  additionalTab?: PetrinautAiAssistant["additionalTab"];
  headerActions?: PetrinautAiAssistant["headerActions"];
  actionsInputMode?: PetrinautAiAssistant["actionsInputMode"];
  attentionAnnouncement?: string;
  hostAttentionCount?: number;
  hostTabSelected?: boolean;
  onHostTabSelectedChange?: (selected: boolean) => void;
  primaryAttention?: boolean;
  primaryLabel?: string;
  resolveToolPresentation?: PetrinautAiAssistant["resolveToolPresentation"];
  renderSystemMessage?: PetrinautAiAssistant["renderSystemMessage"];
  workingLabel?: string;
  /** Goes up each time this page's person sends; see `ThreadProps`. */
  sendCount?: number;
  clearMessagesDisabled?: boolean;
  composerControl?: ReactNode;
  composerStatus?: ReactNode;
  composerFocusRequest?: number;
  experimentStates?: Record<string, AiExperimentState>;
  hostExperimentRunning?: boolean;
  onCancelExperiment?: (toolCallId: string) => void;
  interactiveTools?: readonly PetrinautAiInteractiveTool[];
  isOpen?: boolean;
  messages: PetrinautAiMessage[];
  onClearMessages?: () => void;
  onSelectToolTarget?: (target: AiToolTarget) => void;
  /** Sends the answers to Brunch's questions as the next message. */
  onSendAnswer?: (answer: string) => void;
  status: ChatStatus;
  stopped?: boolean;
  /**
   * Whether typed text would answer a pending tool rather than send a message;
   * prompt chips send as typed text does, so none is offered while it would.
   */
  typedTextAnswersTool?: boolean;
};

// Everything below the panel's title bar: the shell around it, with its
// placement, resizing and title bar, is the plugin panel's.
const contentStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
});

const panelContentStyle = cva({
  variants: {
    visible: {
      false: { display: "none" },
    },
  },
});

const headerButtonStyle = css({
  position: "relative",
  color: "neutral.s90",
  _hover: {
    color: "neutral.s110",
  },
});

const messagesStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  flex: "[1]",
  minHeight: "[0]",
  overflowY: "auto",
  padding: "3",
  paddingBottom: "4",
  overscrollBehavior: "contain",
});

const composerWrapStyle = css({
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  gap: "2",
  padding: "3",
  borderTop: "[1px solid {colors.neutral.bd.subtle}]",
  backgroundColor: "neutral.s00",
  // A tall question dock scrolls inside a capped footer, so the composer and
  // its buttons stay on screen in a short panel.
  flexShrink: 1,
  maxHeight: "[60%]",
  "& > :not([data-answer-dock])": { flexShrink: 0 },
  boxSizing: "border-box",
  minHeight: `[${aiFooterMinHeight}px]`,
  animationName: "[petrinautVoiceSwap]",
  animationDuration: "[200ms]",
  animationTimingFunction: "[ease-out]",
  "@media (prefers-reduced-motion: reduce)": {
    animationName: "[none]",
  },
});

// The composer's place while a review tab shows: its host controls and Stop,
// with no footer at all when it has none. Its own class rather than a variant
// of the composer's, because another package's `display: flex` utility can
// outrank a conditional override in the shared stylesheet.
const reviewFooterStyle = css({
  padding: "3",
  borderTop: "[1px solid {colors.neutral.bd.subtle}]",
  backgroundColor: "neutral.s00",
  flexShrink: 0,
  "&:has(> form > div:empty)": { display: "none" },
});

/**
 * The answer dock and the composer. The only part of the contents that reads
 * the composer's text, so a keystroke renders this and not the transcript.
 */
const DockedComposer = ({
  messages,
  dockEnabled,
  onSendAnswer,
  control,
  hint,
  inputRef,
  textEntry,
  netElements,
  lookupEntities,
  requestDraftReadings,
}: Pick<
  AiAssistantContentsProps,
  "netElements" | "lookupEntities" | "requestDraftReadings"
> & {
  messages: PetrinautAiMessage[];
  dockEnabled: boolean;
  onSendAnswer: (answer: string) => void;
  control?: ReactNode;
  hint?: string;
  inputRef: RefObject<ComposerFieldHandle | null>;
  textEntry: boolean;
}) => {
  const aui = useAui();
  const text = useAuiState((state) => state.composer.text);
  const answerDock = useAnswerDock({
    messages,
    enabled: dockEnabled,
    input: text,
    inputRef,
    onInputChange: (value) => aui.composer().setText(value),
    onSend: onSendAnswer,
  });
  return (
    <>
      {answerDock?.dock}
      <Composer
        control={control}
        hint={hint}
        inputRef={inputRef}
        textEntry={textEntry}
        netElements={netElements}
        lookupEntities={lookupEntities}
        requestDraftReadings={requestDraftReadings}
        takeover={
          answerDock && {
            onSubmit: answerDock.onSubmit,
            sendable: answerDock.sendable,
            submitLabel: answerDock.submitLabel,
          }
        }
      />
    </>
  );
};

/**
 * The pending title of a running tool, for the header of the work fold it
 * runs in. The thread holds no call of a tool the chat hides.
 */
const toolStatusLabelOf =
  (
    resolveToolPresentation: AiAssistantContentsProps["resolveToolPresentation"],
  ) =>
  (toolName: string) =>
    resolveToolPresentation?.({
      toolName,
      state: "pending",
      input: undefined,
      output: undefined,
      error: undefined,
    })?.title;

export const getTranscriptLabel = (
  primaryLabel: string | undefined,
  inputMode: PetrinautAiInputMode,
) => (inputMode === "voice" ? "Voice" : (primaryLabel ?? "AI"));

export const AiAssistantContents = ({
  additionalTab,
  headerActions,
  actionsInputMode,
  attentionAnnouncement,
  experimentStates,
  hostExperimentRunning = false,
  onCancelExperiment,
  clearMessagesDisabled = false,
  composerControl,
  composerStatus,
  composerFocusRequest = 0,
  interactiveTools = EMPTY_INTERACTIVE_TOOLS,
  isOpen = true,
  hostAttentionCount = 0,
  hostTabSelected: controlledHostTabSelected,
  messages,
  onClearMessages,
  onHostTabSelectedChange,
  onSelectToolTarget,
  onSendAnswer,
  primaryLabel,
  primaryAttention = false,
  status,
  stopped = false,
  typedTextAnswersTool = false,
  resolveToolPresentation,
  renderSystemMessage,
  sendCount,
  workingLabel,
  netElements,
  lookupEntities,
  requestDraftReadings,
}: AiAssistantContentsProps) => {
  // A row or card calls the host's handler only when the person acts, so it
  // reads the latest one then, and a new handler draws no finished row again.
  const actions = useRef({ onSelectToolTarget, onCancelExperiment });
  useLayoutEffect(() => {
    actions.current = { onSelectToolTarget, onCancelExperiment };
  });
  const selectToolTarget = useCallback(
    (target: AiToolTarget) => actions.current.onSelectToolTarget?.(target),
    [],
  );
  const cancelExperiment = useCallback(
    (toolCallId: string) => actions.current.onCancelExperiment?.(toolCallId),
    [],
  );
  const selectsToolTarget = onSelectToolTarget !== undefined;
  const cancelsExperiment = onCancelExperiment !== undefined;
  const panelId = useId();
  const aiTabId = `${panelId}-ai`;
  const hostTabId = `${panelId}-host`;
  const [internalHostTabSelected, setInternalHostTabSelected] = useState(false);
  const hostTabSelected = controlledHostTabSelected ?? internalHostTabSelected;
  const showingHostTab = additionalTab !== undefined && hostTabSelected;
  const { notifications } = useAiAssistantEditorApi();
  const isBusy = status === "submitted" || status === "streaming";
  // Brunch's host tab (the Ledger) is for review: composing stays in Chat.
  const reviewingHostTab = showingHostTab;
  const transcriptLabel = getTranscriptLabel(primaryLabel, "text");
  // The runtime says a message requires action while a call in it waits on
  // the person: a pending approval, or a decision the host takes in the chat.
  const awaitingDecision = useAuiState((state) =>
    latestReplyOf(state.thread.messages).some(
      (message) => message.status?.type === "requires-action",
    ),
  );
  const experimentRunning =
    hostExperimentRunning ||
    Object.values(experimentStates ?? {}).some(
      (experimentState) => experimentState.active,
    );
  const composerHint = awaitingDecision
    ? "Waiting for your decision"
    : experimentRunning
      ? "Experiment running"
      : undefined;

  // The plugin panel owns placement, width and resizing.
  const contentRef = useRef<HTMLDivElement>(null);

  const [chipsDismissed, setChipsDismissed] = useState(false);

  // The source keeps one notice object per failure, so each failure posts once.
  const notice = useConversationExtras((extras) => extras.notice);
  const notifiedNoticeRef = useRef<ConversationExtras["notice"]>(undefined);
  useEffect(() => {
    if (notice === undefined) {
      notifiedNoticeRef.current = undefined;
      return;
    }
    if (notifiedNoticeRef.current === notice) {
      return;
    }
    notifiedNoticeRef.current = notice;
    notifications.add(errorNotification("AI assistant error", notice.message));
  }, [notifications, notice]);

  const inputRef = useRef<ComposerFieldHandle | null>(null);

  const showChips = !chipsDismissed && !reviewingHostTab;
  const suppressChips =
    isBusy || experimentRunning || awaitingDecision || typedTextAnswersTool;

  const showHostActions =
    actionsInputMode === undefined || actionsInputMode === "text";
  useEffect(() => {
    if (isOpen) {
      const target = inputRef.current;
      if (target) {
        target.focus();
      } else {
        // A review tab draws no text field and the panel API names no focus
        // target, so focus falls back to the panel.
        // TODO(FE-2046): focus the target the shell's layout and focus contract names.
        contentRef.current
          ?.closest<HTMLElement>("aside")
          ?.focus({ preventScroll: true });
      }
    }
  }, [composerFocusRequest, isOpen]);

  return (
    <>
      {/* The plugin panel draws the icon, dock toggle and Close. */}
      <AssistantPanelTitle
        actions={
          <>
            {showHostActions && headerActions && (
              <div
                className={css({
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  gap: "1",
                })}
              >
                {headerActions}
              </div>
            )}
            {messages.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                className={headerButtonStyle}
                aria-label="New conversation"
                disabled={clearMessagesDisabled}
                onClick={() => onClearMessages?.()}
                prefix={<Icon name="plus" size="sm" />}
                tooltip="New conversation"
              />
            )}
          </>
        }
      >
        {!additionalTab && <span>{transcriptLabel}</span>}
        {additionalTab && (
          <HorizontalTabsHeader
            subViews={[
              {
                id: aiTabId,
                title: transcriptLabel,
                mark: <ChatTabMark />,
                attention: { marker: primaryAttention },
              },
              {
                id: hostTabId,
                title: additionalTab.label,
                mark: <Icon name="bars" size="xs" />,
                attention: { count: hostAttentionCount },
              },
            ]}
            activeTabId={showingHostTab ? hostTabId : aiTabId}
            announcement={attentionAnnouncement}
            styleVariant="pill"
            onTabChange={(tabId) => {
              const selected = tabId === hostTabId;
              setInternalHostTabSelected(selected);
              onHostTabSelectedChange?.(selected);
            }}
          />
        )}
      </AssistantPanelTitle>
      <ThreadPrimitive.Root asChild>
        <div ref={contentRef} className={contentStyle}>
          <BrunchTranscriptHost
            messages={messages}
            renderSystemMessage={renderSystemMessage}
          >
            <InteractiveToolsContext value={interactiveTools}>
              <ToolCallRowSettingsContext
                value={{
                  resolveToolPresentation,
                  onSelectToolTarget: selectsToolTarget
                    ? selectToolTarget
                    : undefined,
                }}
              >
                <ExperimentCardsContext
                  value={{
                    states: experimentStates,
                    onCancel: cancelsExperiment ? cancelExperiment : undefined,
                    onSelectToolTarget: selectsToolTarget
                      ? selectToolTarget
                      : undefined,
                  }}
                >
                  <Thread
                    id={additionalTab ? `tabpanel-${aiTabId}` : undefined}
                    role={additionalTab ? "tabpanel" : undefined}
                    aria-labelledby={
                      additionalTab ? `tab-${aiTabId}` : undefined
                    }
                    hidden={showingHostTab}
                    className={panelContentStyle({ visible: !showingHostTab })}
                    HostPiece={BrunchTranscriptPiece}
                    ToolFallback={ToolCallRow}
                    toolStatusLabel={toolStatusLabelOf(resolveToolPresentation)}
                    workingLabel={workingLabel}
                    sendCount={sendCount}
                    onCopyError={() =>
                      notifications.add(
                        errorNotification("Could not copy the answer"),
                      )
                    }
                  />
                </ExperimentCardsContext>
              </ToolCallRowSettingsContext>
            </InteractiveToolsContext>
          </BrunchTranscriptHost>

          {additionalTab && (
            <div
              id={`tabpanel-${hostTabId}`}
              role="tabpanel"
              aria-labelledby={`tab-${hostTabId}`}
              hidden={!showingHostTab}
              className={`${messagesStyle} ${panelContentStyle({
                visible: showingHostTab,
              })}`}
            >
              {additionalTab.content}
            </div>
          )}

          {showingHostTab && (
            <BrunchResponseStatus busy={isBusy} workingLabel={workingLabel} />
          )}

          {composerStatus}
          <div
            className={reviewingHostTab ? reviewFooterStyle : composerWrapStyle}
            data-review={reviewingHostTab || undefined}
          >
            {showChips && (
              <AuiIf
                condition={(state) => state.suggestions.suggestions.length > 0}
              >
                {/* Suppressed chips keep their space, hidden and out of reach. */}
                <div
                  className={css({
                    display: "block",
                    '&[data-suppressed="true"]': { visibility: "hidden" },
                  })}
                  data-brunch
                  data-suppressed={suppressChips || undefined}
                  aria-hidden={suppressChips || undefined}
                  inert={suppressChips}
                >
                  <PromptChips
                    disabled={suppressChips}
                    onDismiss={() => setChipsDismissed(true)}
                  />
                </div>
              </AuiIf>
            )}
            {!reviewingHostTab && <ComposerSelection />}
            <DockedComposer
              messages={messages}
              dockEnabled={
                onSendAnswer !== undefined &&
                !isBusy &&
                !stopped &&
                !reviewingHostTab
              }
              onSendAnswer={(text) => onSendAnswer?.(text)}
              control={composerControl}
              hint={composerHint}
              inputRef={inputRef}
              textEntry={!reviewingHostTab}
              netElements={netElements}
              lookupEntities={lookupEntities}
              requestDraftReadings={requestDraftReadings}
            />
          </div>
        </div>
      </ThreadPrimitive.Root>
    </>
  );
};
