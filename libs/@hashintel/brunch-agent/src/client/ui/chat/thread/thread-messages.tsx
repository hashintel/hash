import {
  ActionBarPrimitive,
  AuiIf,
  ErrorPrimitive,
  groupPartByType,
  MessagePartPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type AssistantState,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { use, useEffect, type ReactNode } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { HashIcon } from "@hashintel/ds-icons";

import { messageTextOf, promptToResend } from "../../../thread/reading";
import { isActive, isStopped } from "../../shared/message-status";
import { useThreadExtras } from "../../shared/thread-extras";
import { Markdown } from "../markdown";
import { markdownStyle } from "../markdown/markdown-style";
import { SentUsingVoiceMark } from "./sent-using-voice-mark";
import {
  answerActionsStyle,
  answerStyle,
  endingNoteStyle,
  messageStyle,
  systemNoteIconStyle,
  systemNoteStyle,
  userTextStyle,
} from "./styles";
import {
  answerFinished,
  answersOf,
  isPlaceholder,
  replyEndedSinceLastSend,
} from "./thread-rules";
import { ThreadSettingsContext } from "./thread-settings";
import { UserMessageText } from "./user-message-text";
import { ReasoningGroup, ReasoningText, ToolGroup, WorkFold } from "./work";
import { ThreadWorkingRow } from "./work-status";

/**
 * A system note: the thread's own plain note with its text, or the host's
 * content in its place.
 */
export const ThreadSystemNote = ({
  text,
  children,
  ...rootProps
}: Omit<MessagePrimitive.Root.Props, "asChild"> & { text?: string }) =>
  children === undefined ? (
    <div
      {...rootProps}
      role="note"
      data-role="system"
      className={systemNoteStyle}
    >
      <Icon name="info" size="xs" className={systemNoteIconStyle} />
      {/* A note's text parts arrive a line apart; keep them so. */}
      <div className={css({ whiteSpace: "pre-line" })}>{text}</div>
    </div>
  ) : (
    <div {...rootProps} role="note" data-role="system">
      {children}
    </div>
  );

const SystemMessage = () => {
  const { HostPiece } = use(ThreadSettingsContext);
  const messageId = useAuiState((state) => state.message.id);
  const text = useAuiState((state) => messageTextOf(state.message.content));
  return HostPiece === undefined ? (
    <MessagePrimitive.Root asChild>
      <ThreadSystemNote text={text} />
    </MessagePrimitive.Root>
  ) : (
    <MessagePrimitive.Root>
      <HostPiece messageId={messageId} place="system-note" />
    </MessagePrimitive.Root>
  );
};

const isVoice = (custom: Record<string, unknown>) => custom.source === "voice";

const UserText = () => (
  <MessagePartPrimitive.Text component={UserMessageText} />
);

/** The bubble draws the user's text; a data part draws nothing in it while no renderer is registered for its name. */
const userPartComponents = { Text: UserText };

/**
 * A message of this page's whose admission was lost twice, so it may or may
 * not have reached the conversation: its retry sends it again under the same
 * delivery key, which the server answers with the original submission if it
 * did. It is not Retry of an answer, which sends the prompt as a new turn.
 */
const UnconfirmedSend = ({ messageId }: { messageId: string }) => {
  const retrySend = useThreadExtras((extras) => extras.retrySend);
  return (
    <div className={endingNoteStyle} role="status">
      May not have been sent{" "}
      <Button size="xs" variant="ghost" onClick={() => retrySend(messageId)}>
        Retry sending
      </Button>
    </div>
  );
};

const UserMessage = () => {
  const { HostPiece } = use(ThreadSettingsContext);
  const messageId = useAuiState((state) => state.message.id);
  const voice = useAuiState((state) => isVoice(state.message.metadata.custom));
  const unconfirmed = useAuiState(
    (state) => state.message.metadata.custom.unconfirmed === true,
  );
  return (
    <MessagePrimitive.Root
      className={messageStyle({ role: "user" })}
      data-role="user"
      data-voice-origin={voice || undefined}
    >
      <div className={userTextStyle} data-user-bubble>
        {voice && <SentUsingVoiceMark />}
        <div className={css({ minWidth: "[0]" })}>
          <MessagePrimitive.Parts components={userPartComponents} />
        </div>
      </div>
      {HostPiece && <HostPiece messageId={messageId} place="after-user-text" />}
      {unconfirmed && <UnconfirmedSend messageId={messageId} />}
    </MessagePrimitive.Root>
  );
};

const AnswerText = () => {
  const text = useAuiState((state) =>
    state.part.type === "text" ? state.part.text : "",
  );
  const streaming = useAuiState(
    (state) => state.part.status.type === "running",
  );
  return (
    <div className={markdownStyle}>
      <Markdown isStreaming={streaming} linkRecords>
        {text}
      </Markdown>
      {/* This part's own state: a finished text part stops streaming while its turn runs on. */}
      <MessagePartPrimitive.InProgress>
        <span data-streaming hidden />
      </MessagePartPrimitive.InProgress>
    </div>
  );
};

/** One run of a reply's text, framed as an answer where it was written. */
const AnswerFrame = ({
  group,
  children,
}: {
  group: MessagePrimitive.GroupedParts.GroupPart;
  children: ReactNode;
}) => {
  const active = useAuiState((state) => isActive(state.message.status));
  return (
    <div
      className={answerStyle}
      data-answer="brunch"
      data-active={active || undefined}
      data-streaming={group.status.type === "running" || undefined}
    >
      {children}
    </div>
  );
};

/**
 * Says the reply is working while it runs with no visible part running: before
 * its first part, between steps, and under an answer while a hidden tool runs.
 * A running fold says so itself in its header.
 */
const ReplyIndicator = () => {
  const { workingLabel } = use(ThreadSettingsContext);
  const idle = useAuiState((state) =>
    state.message.parts.every((part) => part.status.type !== "running"),
  );
  return idle ? <ThreadWorkingRow label={workingLabel} /> : null;
};

const ToolCall = (part: ToolCallMessagePartProps) => {
  const { ToolFallback } = use(ThreadSettingsContext);
  return ToolFallback === undefined ? null : <ToolFallback {...part} />;
};

/**
 * A reply's reasoning and tool calls gather into work folds, each holding its
 * reasoning and its calls; its text sits between them where it was written. A
 * standalone tool, such as a card, stands outside any group.
 */
const replyGroups = groupPartByType({
  reasoning: ["group-work", "group-reasoning"],
  "tool-call": ["group-work", "group-tool"],
  "standalone-tool-call": [],
  text: ["group-answer"],
});

type ReplyGroupKey = ReturnType<typeof replyGroups>[number];

const renderReplyPart = ({
  part,
  children,
}: MessagePrimitive.GroupedParts.RenderInfo<ReplyGroupKey>) => {
  switch (part.type) {
    case "group-work":
      return <WorkFold group={part}>{children}</WorkFold>;
    case "group-reasoning":
      return <ReasoningGroup group={part}>{children}</ReasoningGroup>;
    case "group-tool":
      return <ToolGroup group={part}>{children}</ToolGroup>;
    case "group-answer":
      return <AnswerFrame group={part}>{children}</AnswerFrame>;
    case "text":
      return <AnswerText />;
    case "reasoning":
      return <ReasoningText />;
    case "tool-call":
      return part.toolUI ?? <ToolCall {...part} />;
    case "indicator":
      return <ReplyIndicator />;
    default:
      // Its registered UI, when the runtime has one; otherwise nothing.
      return null;
  }
};

/**
 * Copies the answer's text and marks the message copied for a moment. Its own
 * button over the message's copy text and copied state, rather than the action
 * bar's Copy, because a finished answer copies while its turn still runs and a
 * failed write reaches the host.
 */
const CopyAnswer = () => {
  const { callbacks } = use(ThreadSettingsContext);
  const aui = useAui();
  const copied = useAuiState((state) => state.message.isCopied);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(
      () => aui.message().setIsCopied(false),
      1_200,
    );
    return () => window.clearTimeout(timer);
  }, [aui, copied]);
  return (
    <Button
      size="xs"
      variant="ghost"
      aria-label={copied ? "Answer copied" : "Copy answer"}
      tooltip={copied ? "Copied" : "Copy"}
      prefix={<HashIcon name={copied ? "check" : "copy"} size={14} />}
      onClick={() => {
        const message = aui.message();
        void (async () => {
          try {
            await navigator.clipboard.writeText(message.getCopyText());
            message.setIsCopied(true);
          } catch (error) {
            callbacks.current.onCopyError?.(error);
          }
        })();
      }}
    />
  );
};

/**
 * Retry is offered under an answer whose prompt has text to send again, while
 * no reply runs and the provider can resend one. The rule reads the prompt the
 * provider's reload sends, so the two agree.
 */
const offersRetry = (state: AssistantState) =>
  state.thread.capabilities.reload &&
  !state.thread.isRunning &&
  promptToResend(state.thread.messages, state.message.parentId) !== undefined;

/** Sends the answer's prompt again through assistant-ui's reload. */
const RetryAnswer = () => (
  <ActionBarPrimitive.Reload asChild>
    <Button
      size="xs"
      variant="ghost"
      aria-label="Retry answer"
      tooltip="Retry as a new turn"
      prefix={<HashIcon name="rotate" size={14} />}
    />
  </ActionBarPrimitive.Reload>
);

/**
 * A finished answer's actions. Every answer draws them; the stylesheet shows
 * only the latest answer's, and keeps the others reachable by keyboard.
 */
const AnswerActions = () => {
  const latestAnswer = useAuiState(
    (state) =>
      answersOf(state.thread.messages).latestAnswerId === state.message.id,
  );
  return (
    <ActionBarPrimitive.Root
      className={answerActionsStyle}
      data-answer-actions
      data-latest-answer={latestAnswer || undefined}
    >
      <CopyAnswer />
      <AuiIf condition={offersRetry}>
        <RetryAnswer />
      </AuiIf>
    </ActionBarPrimitive.Root>
  );
};

const AssistantMessage = () => {
  const { HostPiece } = use(ThreadSettingsContext);
  const messageId = useAuiState((state) => state.message.id);
  const voice = useAuiState((state) => isVoice(state.message.metadata.custom));
  const hostPiece = (place: "before-answer" | "after-answer") =>
    HostPiece && <HostPiece messageId={messageId} place={place} />;

  return (
    <>
      <MessagePrimitive.Root
        className={messageStyle({ role: "assistant" })}
        data-role="assistant"
        data-voice-origin={voice || undefined}
      >
        {hostPiece("before-answer")}
        <MessagePrimitive.GroupedParts groupBy={replyGroups} indicator="always">
          {renderReplyPart}
        </MessagePrimitive.GroupedParts>
        {hostPiece("after-answer")}
        <AuiIf condition={(state) => isStopped(state.message.status)}>
          <div className={endingNoteStyle}>Response stopped</div>
        </AuiIf>
        <MessagePrimitive.Error>
          <ErrorPrimitive.Root className={endingNoteStyle}>
            {/* The view carries no error text, so the note says Brunch's own words. */}
            <ErrorPrimitive.Message>Response failed</ErrorPrimitive.Message>
          </ErrorPrimitive.Root>
        </MessagePrimitive.Error>
        <AuiIf condition={(state) => answerFinished(state.message.content)}>
          <AnswerActions />
        </AuiIf>
      </MessagePrimitive.Root>
      <AuiIf
        condition={(state) => state.message.metadata.custom.noReply === true}
      >
        <div className={endingNoteStyle} role="status">
          No reply received
        </div>
      </AuiIf>
    </>
  );
};

/**
 * The runtime's stand-in for a reply that hasn't started, drawn only while no
 * reply of the conversation's own is active and none since the last user
 * message has ended: the runtime adds it after a trailing system note even
 * while the reply above that note runs or has ended.
 */
const ReplyStandIn = () => (
  <AuiIf
    condition={(state) =>
      !replyEndedSinceLastSend(state.thread.messages) &&
      !state.thread.messages.some(
        (message) =>
          message.role === "assistant" &&
          !isPlaceholder(message) &&
          isActive(message.status),
      )
    }
  >
    <AssistantMessage />
  </AuiIf>
);

/** `ThreadPrimitive.Messages`'s render function: one component per message, by role. */
export const renderThreadMessage: NonNullable<
  ThreadPrimitive.Messages.Props["children"]
> = ({ message }) =>
  message.role === "user" ? (
    <UserMessage />
  ) : message.role === "system" ? (
    <SystemMessage />
  ) : isPlaceholder(message) ? (
    <ReplyStandIn />
  ) : (
    <AssistantMessage />
  );
