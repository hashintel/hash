/**
 * The conversation: questions, and answers made of text, the steps the
 * agent took, the views it drew and the edits it proposed.
 */

import { useEffect, useRef, type ReactNode } from "react";

import { describeToolCall } from "../tool-steps";
import { AnswerText } from "./answer-text";
import { ProposalCard } from "./proposal-card";
import { ViewFigure } from "./view-figure";

import type { AnswerBlock, AnswerStatus, Thread, ThreadEntry } from "../thread";

type ToolBlock = Extract<AnswerBlock, { kind: "tool" }>;
type Group = AnswerBlock | { kind: "steps"; steps: ToolBlock[] };

const ToolStep = ({ block }: { block: ToolBlock }) => (
  <li className="pnd-chat-step" data-state={block.state}>
    {describeToolCall(block.name, block.input, block.output)}
  </li>
);

/** Consecutive tool calls read as one list of steps. */
const groupBlocks = (blocks: AnswerBlock[]): Group[] =>
  blocks.reduce<Group[]>((groups, block) => {
    const last = groups.at(-1);
    if (block.kind !== "tool") {
      return [...groups, block];
    }
    return last?.kind === "steps"
      ? groups.with(-1, { kind: "steps", steps: [...last.steps, block] })
      : [...groups, { kind: "steps", steps: [block] }];
  }, []);

const formatTokens = (count: number): string =>
  count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);

const StatusLine = ({ status }: { status: AnswerStatus }) => {
  switch (status.state) {
    case "streaming":
      return (
        <p className="pnd-chat-thinking" aria-live="polite">
          Working…
        </p>
      );
    case "failed":
      return (
        <p className="pnd-chat-error" role="alert">
          {status.message}
        </p>
      );
    case "done":
      return (
        <p className="pnd-chat-meta">
          {status.model}
          {status.usage.inputTokens + status.usage.outputTokens === 0
            ? null
            : ` · ${formatTokens(status.usage.inputTokens + status.usage.cacheReadTokens + status.usage.cacheWriteTokens)} in · ${formatTokens(status.usage.outputTokens)} out`}
          {status.stopReason === "end"
            ? null
            : ` · stopped: ${status.stopReason}`}
        </p>
      );
  }
};

const Answer = ({
  entry,
}: {
  entry: Extract<ThreadEntry, { kind: "answer" }>;
}) => (
  <article className="pnd-chat-answer">
    {groupBlocks(entry.blocks).map((group) => {
      switch (group.kind) {
        case "steps":
          return (
            <ul key={group.steps[0]?.id} className="pnd-chat-steps">
              {group.steps.map((step) => (
                <ToolStep key={step.id} block={step} />
              ))}
            </ul>
          );
        case "text":
          return <AnswerText key={group.id} text={group.text} />;
        case "view":
          return <ViewFigure key={group.id} graph={group.graph} />;
        case "proposal":
          return (
            <ProposalCard key={group.proposal.id} proposal={group.proposal} />
          );
        case "tool":
          return null;
      }
    })}
    <StatusLine status={entry.status} />
  </article>
);

export const ThreadView = ({
  thread,
  empty,
}: {
  thread: Thread;
  /** What an empty conversation shows. */
  empty: ReactNode;
}) => {
  // Follows the newest content unless the reader scrolled up from it; a
  // new question follows again.
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const asked = thread.entries.length;
  useEffect(() => {
    following.current = true;
  }, [asked]);
  useEffect(() => {
    const element = scroller.current;
    if (element !== null && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [thread.entries]);
  const onScroll = (): void => {
    const element = scroller.current;
    if (element !== null) {
      following.current =
        element.scrollHeight - element.scrollTop - element.clientHeight < 48;
    }
  };
  return (
    <div className="pnd-chat-thread" ref={scroller} onScroll={onScroll}>
      {thread.entries.length === 0
        ? empty
        : thread.entries.map((entry) =>
            entry.kind === "question" ? (
              <p key={entry.id} className="pnd-chat-question">
                {entry.text}
              </p>
            ) : (
              <Answer key={entry.id} entry={entry} />
            ),
          )}
    </div>
  );
};
