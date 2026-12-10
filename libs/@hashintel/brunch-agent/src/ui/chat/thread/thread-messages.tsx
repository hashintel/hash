import {
  AuiIf,
  ErrorPrimitive,
  groupPartByType,
  MessagePartPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import { use, useEffect, useState } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { HashIcon } from "@hashintel/ds-icons";

import { ModelMarkdown } from "../ai-assistant-panel/ai-assistant-contents/shared/model-markdown";
import { markdownStyle } from "./markdown-style";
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
  isActive,
  isPlaceholder,
  isStopped,
  tailStatusOf,
  textOf,
} from "./thread-rules";
import {
  ThreadSettingsContext,
  ToolStatusLabelContext,
} from "./thread-settings";
import { ThreadWorkingRow } from "./work-status";

import type { ThreadAssistantMessagePart } from "@assistant-ui/react";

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
  const text = useAuiState((state) => textOf(state.message.content));
  return HostPiece === undefined ? (
    <MessagePrimitive.Root asChild>
      <ThreadSystemNote text={text} />
    </MessagePrimitive.Root>
  ) : (
    <MessagePrimitive.Root>
      <HostPiece
        messageId={messageId}
        place="system-note"
        active={false}
        stopped={false}
      />
    </MessagePrimitive.Root>
  );
};

const isVoice = (custom: Record<string, unknown>) => custom.source === "voice";

const UserText = () => <MessagePartPrimitive.Text component="div" />;

/** The bubble draws the user's text; a data part draws nothing in it while no renderer is registered for its name. */
const userPartComponents = { Text: UserText };

const UserMessage = () => {
  const { HostPiece } = use(ThreadSettingsContext);
  const messageId = useAuiState((state) => state.message.id);
  const voice = useAuiState((state) => isVoice(state.message.metadata.custom));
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
      {HostPiece && (
        <HostPiece
          messageId={messageId}
          place="after-user-text"
          active={false}
          stopped={false}
        />
      )}
    </MessagePrimitive.Root>
  );
};

const AnswerText = () => {
  const text = useAuiState((state) =>
    state.part.type === "text" ? state.part.text : "",
  );
  return (
    <div className={markdownStyle}>
      <ModelMarkdown>{text}</ModelMarkdown>
      {/* This part's own state: a finished text part stops streaming while its turn runs on. */}
      <MessagePartPrimitive.InProgress>
        <span data-streaming hidden />
      </MessagePartPrimitive.InProgress>
    </div>
  );
};

/**
 * A reply's parts, inside the answer's frame once the reply has text. Its
 * calls and reasoning draw nothing here, so all its text shares one frame.
 */
const ReplyAnswer = ({
  children,
}: Pick<MessagePrimitive.GroupedParts.RenderInfo, "children">) => {
  const hasText = useAuiState((state) =>
    state.message.parts.some((part) => part.type === "text"),
  );
  const active = useAuiState((state) => isActive(state.message.status));
  const streaming = useAuiState((state) =>
    state.message.parts.some(
      (part) => part.type === "text" && part.status.type === "running",
    ),
  );
  return hasText ? (
    <div
      className={answerStyle}
      data-answer="brunch"
      data-active={active || undefined}
      data-streaming={streaming || undefined}
    >
      {children}
    </div>
  ) : (
    children
  );
};

/** Stands where a reply's first part will appear, while it runs with none. */
const ReplyIndicator = () => {
  const { workingLabel } = use(ThreadSettingsContext);
  return <ThreadWorkingRow label={workingLabel} />;
};

const inReply = ["group-reply"] as const;

/** Every kind of part a reply holds goes in its one group. */
const replyGroups = groupPartByType({
  text: inReply,
  reasoning: inReply,
  "tool-call": inReply,
  source: inReply,
  file: inReply,
  image: inReply,
  data: inReply,
  "generative-ui": inReply,
} satisfies Record<ThreadAssistantMessagePart["type"], typeof inReply>);

const renderReplyPart = ({
  part,
  children,
}: MessagePrimitive.GroupedParts.RenderInfo<(typeof inReply)[number]>) => {
  switch (part.type) {
    case "group-reply":
      return <ReplyAnswer>{children}</ReplyAnswer>;
    case "text":
      return <AnswerText />;
    case "indicator":
      return <ReplyIndicator />;
    default:
      // The host's pieces draw a reply's reasoning, calls and data; an empty
      // fragment keeps a component the runtime has for one from drawing it again.
      return <></>;
  }
};

/** Under an answer whose text is finished while its turn runs on: what still runs. */
const AnswerTailStatus = () => {
  const { workingLabel } = use(ThreadSettingsContext);
  const toolStatusLabel = use(ToolStatusLabelContext);
  const label = useAuiState((state) => {
    const tail = tailStatusOf(state.message.content, state.message.status);
    if (tail === undefined) return undefined;
    return (
      (tail === "working" ? undefined : toolStatusLabel?.(tail.toolName)) ??
      workingLabel
    );
  });
  return label === undefined ? null : <ThreadWorkingRow label={label} tail />;
};

const AnswerActions = ({
  messageId,
  answer,
}: {
  messageId: string;
  answer: string;
}) => {
  const { offersRetry, callbacks } = use(ThreadSettingsContext);
  const aui = useAui();
  const latestAnswer = useAuiState(
    (state) => answersOf(state.thread.messages).latestAnswerId === messageId,
  );
  const retryable = useAuiState(
    (state) =>
      offersRetry &&
      !state.thread.isRunning &&
      answersOf(state.thread.messages).retryPrompts.has(messageId),
  );
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div
      className={answerActionsStyle}
      data-answer-actions
      data-latest-answer={latestAnswer || undefined}
    >
      <Button
        size="xs"
        variant="ghost"
        aria-label={copied ? "Answer copied" : "Copy answer"}
        tooltip={copied ? "Copied" : "Copy"}
        prefix={<HashIcon name={copied ? "check" : "copy"} size={14} />}
        onClick={() => {
          void (async () => {
            try {
              await navigator.clipboard.writeText(answer);
              setCopied(true);
            } catch (error) {
              callbacks.current.onCopyError?.(error);
            }
          })();
        }}
      />
      {retryable && (
        <Button
          size="xs"
          variant="ghost"
          aria-label="Retry answer"
          tooltip="Retry as a new turn"
          prefix={<HashIcon name="rotate" size={14} />}
          onClick={() => {
            const prompt = answersOf(
              aui.thread().getState().messages,
            ).retryPrompts.get(messageId);
            if (prompt !== undefined) callbacks.current.onRetry?.(prompt);
          }}
        />
      )}
    </div>
  );
};

const AssistantMessage = () => {
  const { HostPiece } = use(ThreadSettingsContext);
  const messageId = useAuiState((state) => state.message.id);
  const content = useAuiState((state) => state.message.content);
  const active = useAuiState((state) => isActive(state.message.status));
  const stopped = useAuiState((state) => isStopped(state.message.status));
  const voice = useAuiState((state) => isVoice(state.message.metadata.custom));
  const hostPiece = (place: "before-answer" | "after-answer") =>
    HostPiece && (
      <HostPiece
        messageId={messageId}
        place={place}
        active={active}
        stopped={stopped}
      />
    );

  return (
    <>
      <MessagePrimitive.Root
        className={messageStyle({ role: "assistant" })}
        data-role="assistant"
        data-voice-origin={voice || undefined}
      >
        {hostPiece("before-answer")}
        <MessagePrimitive.GroupedParts groupBy={replyGroups} indicator="empty">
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
        <AnswerTailStatus />
        {answerFinished(content) && (
          <AnswerActions messageId={messageId} answer={textOf(content)} />
        )}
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
 * reply of the conversation's own is active: the runtime adds it after a
 * trailing system note even while the reply above that note runs.
 */
const ReplyStandIn = () => (
  <AuiIf
    condition={(state) =>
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
