/**
 * Brunch's chat transcript on assistant-ui's primitives. It reads the thread
 * from assistant-ui's state alone, under `ConversationRuntimeProvider`: a
 * reply's reasoning and tool calls in work folds, its text between them, and
 * a tool's own UI from the runtime's toolkit. It places what the runtime
 * doesn't hold (what earlier Voice turns left, a host's system notes) as
 * pieces a host draws.
 */

import { AuiIf, ThreadPrimitive, useThreadViewport } from "@assistant-ui/react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { cx } from "@hashintel/ds-helpers/css";

import { AiAssistantIcon } from "./thread/ai-assistant-icon";
import { OutOfDateStatus } from "./thread/out-of-date-status";
import {
  emptyStyle,
  scrollToLatestStyle,
  viewportFooterStyle,
  viewportStyle,
} from "./thread/styles";
import { renderThreadMessage } from "./thread/thread-messages";
import {
  ThreadSettingsContext,
  ToolStatusLabelContext,
  type ThreadCallbacks,
  type ThreadProps,
} from "./thread/thread-settings";

export { collapsibleContentStyle } from "./thread/collapsible-content-style";
export { markdownStyle } from "./thread/markdown-style";
export { answerStyle } from "./thread/styles";
export { ThreadSystemNote } from "./thread/thread-messages";
export type {
  ThreadPiecePlace,
  ThreadPieceProps,
  ThreadProps,
} from "./thread/thread-settings";
export { useElapsedTime } from "./thread/use-elapsed-time";

const EmptyThread = () => (
  <div className={emptyStyle}>
    <AiAssistantIcon size={28} />
    <div>Describe your process, or ask about the current model.</div>
  </div>
);

/**
 * The way back down, over the bottom of the visible transcript while the
 * reader has scrolled up from the end. Its footer stays in place at the end,
 * so the button coming and going never moves the transcript.
 */
const ScrollToLatest = () => {
  const atBottom = useThreadViewport((state) => state.isAtBottom);
  return (
    <ThreadPrimitive.ViewportFooter className={viewportFooterStyle}>
      {!atBottom && (
        <div className={scrollToLatestStyle}>
          <ThreadPrimitive.ScrollToBottom asChild>
            <Button
              size="xs"
              variant="subtle"
              tone="neutral"
              shape="round"
              aria-label="Scroll to latest"
              tooltip="Scroll to latest"
              prefix={<Icon name="chevronDown" size="xs" />}
            />
          </ThreadPrimitive.ScrollToBottom>
        </div>
      )}
    </ThreadPrimitive.ViewportFooter>
  );
};

/**
 * Takes the reader to the end when this page's person sends, as `sendCount`
 * says; assistant-ui's following keeps them there as the message and its
 * reply arrive. A run alone doesn't move them.
 */
const FollowOwnSends = ({
  sendCount,
}: Required<Pick<ThreadProps, "sendCount">>) => {
  const scrollToBottom = useThreadViewport((state) => state.scrollToBottom);
  const followedCount = useRef(sendCount);
  useEffect(() => {
    if (followedCount.current === sendCount) return;
    followedCount.current = sendCount;
    scrollToBottom();
  }, [scrollToBottom, sendCount]);
  return null;
};

/**
 * The transcript: the thread's messages in the runtime's order, one "Working…"
 * while a reply runs with nothing visible running (the runtime's stand-in for
 * a reply included), a line saying so while the conversation reconnects, and a
 * way back to the end. Its viewport
 * follows new content unless the reader scrolls up, goes to the end when this
 * page's person sends, and opens a conversation at its end. The host puts
 * `ThreadPrimitive.Root` around it and its composer.
 */
export const Thread = ({
  HostPiece,
  ToolFallback,
  onCopyError,
  toolStatusLabel,
  workingLabel = "Working…",
  sendCount = 0,
  className,
  ...viewportProps
}: ThreadProps) => {
  const callbacks = useRef<ThreadCallbacks>({ onCopyError });
  useLayoutEffect(() => {
    callbacks.current = { onCopyError };
  });
  const settings = useMemo(
    () => ({ HostPiece, ToolFallback, workingLabel, callbacks }),
    [HostPiece, ToolFallback, workingLabel],
  );

  return (
    <ThreadSettingsContext value={settings}>
      <ToolStatusLabelContext value={toolStatusLabel}>
        <ThreadPrimitive.Viewport
          {...viewportProps}
          className={cx(viewportStyle, className)}
          data-testid="ai-transcript"
          scrollToBottomOnRunStart={false}
        >
          <FollowOwnSends sendCount={sendCount} />
          <AuiIf condition={(state) => state.thread.isEmpty}>
            <EmptyThread />
          </AuiIf>
          <ThreadPrimitive.Messages>
            {renderThreadMessage}
          </ThreadPrimitive.Messages>
          <OutOfDateStatus />
          <ScrollToLatest />
        </ThreadPrimitive.Viewport>
      </ToolStatusLabelContext>
    </ThreadSettingsContext>
  );
};
