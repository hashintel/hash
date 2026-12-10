/**
 * Brunch's chat transcript on assistant-ui's primitives. It reads the thread
 * from assistant-ui's state alone, under `ConversationRuntimeProvider`, and
 * places what it doesn't draw from the runtime (the Activity fold, cards,
 * what earlier Voice turns left, a host's system notes) as pieces a host
 * draws.
 */

import {
  ThreadPrimitive,
  useAuiState,
  useThreadViewport,
} from "@assistant-ui/react";
import {
  type ComponentPropsWithoutRef,
  type ComponentType,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { cx } from "@hashintel/ds-helpers/css";

import { AiAssistantIcon } from "./thread/ai-assistant-icon";
import {
  emptyStyle,
  messageStyle,
  scrollToLatestStyle,
  viewportFooterStyle,
  viewportStyle,
} from "./thread/styles";
import { renderThreadMessage } from "./thread/thread-messages";
import { isEmptyThread, showsWorkingRow } from "./thread/thread-rules";
import {
  ThreadSettingsContext,
  ToolStatusLabelContext,
  type ThreadCallbacks,
  type ThreadPieceProps,
} from "./thread/thread-settings";
import { ThreadWorkingRow } from "./thread/work-status";

export { markdownStyle } from "./thread/markdown-style";
export { answerStyle } from "./thread/styles";
export { ThreadSystemNote } from "./thread/thread-messages";
export type {
  ThreadPiecePlace,
  ThreadPieceProps,
} from "./thread/thread-settings";
export {
  WorkIcon,
  workFoldStyle,
  workTriggerStyle,
} from "./thread/work-status";

export type ThreadProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "children" | "onScroll"
> & {
  /**
   * Draws what the thread places but doesn't draw itself. Must be a stable
   * component: the thread draws nothing in those places without it.
   */
  readonly HostPiece?: ComponentType<ThreadPieceProps>;
  /** Offers "Retry answer"; called with the text of the user message the answer replied to. */
  readonly onRetry?: (prompt: string) => void;
  /** "Copy answer" failed. */
  readonly onCopyError?: (error: unknown) => void;
  /**
   * Names a tool call still running after an answer's text is finished, for
   * the status under the answer. Undefined falls back to `workingLabel`.
   */
  readonly toolStatusLabel?: (toolName: string) => string | undefined;
  /** What the thread says while it works and names nothing more specific. Defaults to "Working…". */
  readonly workingLabel?: string;
  /**
   * Goes up each time this page's person sends, from the composer or from
   * anywhere else; the thread takes the reader to the end when it changes.
   */
  readonly sendCount?: number;
  /**
   * This page's latest send is out and its reply hasn't begun, whether or not
   * the thread shows the sent message; the working row stands for the reply.
   */
  readonly awaitingReplyToSend?: boolean;
};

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
const FollowOwnSends = ({ sendCount }: { readonly sendCount: number }) => {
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
 * The transcript: the thread's messages in the runtime's order, the working
 * row while a reply hasn't started, a status under an answer whose text is
 * finished while its turn still runs, and a way back to the end. Its viewport
 * follows new content unless the reader scrolls up, goes to the end when this
 * page's person sends, and opens a conversation at its end.
 */
export const Thread = ({
  HostPiece,
  onRetry,
  onCopyError,
  toolStatusLabel,
  workingLabel = "Working…",
  sendCount = 0,
  awaitingReplyToSend = false,
  className,
  ...viewportProps
}: ThreadProps) => {
  const callbacks = useRef<ThreadCallbacks>({ onRetry, onCopyError });
  useLayoutEffect(() => {
    callbacks.current = { onRetry, onCopyError };
  });
  const offersRetry = onRetry !== undefined;
  const settings = useMemo(
    () => ({ HostPiece, offersRetry, workingLabel, callbacks }),
    [HostPiece, offersRetry, workingLabel],
  );
  const empty = useAuiState((state) => isEmptyThread(state.thread.messages));
  const working = useAuiState((state) =>
    showsWorkingRow(
      state.thread.messages,
      state.thread.isRunning,
      awaitingReplyToSend,
    ),
  );

  return (
    <ThreadSettingsContext value={settings}>
      <ToolStatusLabelContext value={toolStatusLabel}>
        <ThreadPrimitive.Root asChild>
          <ThreadPrimitive.Viewport
            {...viewportProps}
            className={cx(viewportStyle, className)}
            data-testid="ai-transcript"
            scrollToBottomOnRunStart={false}
          >
            <FollowOwnSends sendCount={sendCount} />
            {empty && <EmptyThread />}
            <ThreadPrimitive.Messages>
              {renderThreadMessage}
            </ThreadPrimitive.Messages>
            {working && (
              <div
                className={messageStyle({ role: "assistant" })}
                data-role="assistant"
              >
                <ThreadWorkingRow label={workingLabel} />
              </div>
            )}
            <ScrollToLatest />
          </ThreadPrimitive.Viewport>
        </ThreadPrimitive.Root>
      </ToolStatusLabelContext>
    </ThreadSettingsContext>
  );
};
