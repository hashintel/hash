/**
 * The conversation as the panel shows it: each question, and the answer
 * built from the events its turn streamed. Plain data and pure transitions;
 * the hook that owns it only feeds events in.
 */

import type { Proposal, ServerEvent, Usage, ViewGraph } from "./protocol";

export type ToolState = "running" | "done" | "failed";

export type AnswerBlock =
  /** A run of text between steps; its id is where it started in the answer. */
  | { kind: "text"; id: string; text: string }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: unknown;
      state: ToolState;
      output?: unknown;
    }
  | { kind: "view"; id: string; graph: ViewGraph }
  | { kind: "proposal"; proposal: Proposal };

export type AnswerStatus =
  | { state: "streaming" }
  | { state: "done"; model: string; usage: Usage; stopReason: string }
  | { state: "failed"; message: string };

export type ThreadEntry =
  | { kind: "question"; id: string; text: string }
  | { kind: "answer"; id: string; blocks: AnswerBlock[]; status: AnswerStatus };

export interface Thread {
  /** The server's conversation, once the first question created it. */
  conversationId: string | null;
  entries: ThreadEntry[];
}

export const emptyThread: Thread = { conversationId: null, entries: [] };

export const isRunning = (thread: Thread): boolean => {
  const last = thread.entries.at(-1);
  return last?.kind === "answer" && last.status.state === "streaming";
};

export const withConversation = (
  thread: Thread,
  conversationId: string,
): Thread => ({ ...thread, conversationId });

/** A question, and the answer that will stream in under it. */
export const ask = (thread: Thread, text: string, id: string): Thread => ({
  ...thread,
  entries: [
    ...thread.entries,
    { kind: "question", id: `${id}-q`, text },
    { kind: "answer", id, blocks: [], status: { state: "streaming" } },
  ],
});

const updateLastAnswer = (
  thread: Thread,
  change: (answer: Extract<ThreadEntry, { kind: "answer" }>) => ThreadEntry,
): Thread => {
  const index = thread.entries.findLastIndex(
    (entry) => entry.kind === "answer",
  );
  const answer = thread.entries[index];
  if (answer?.kind !== "answer" || answer.status.state !== "streaming") {
    return thread;
  }
  return { ...thread, entries: thread.entries.with(index, change(answer)) };
};

const appendText = (blocks: AnswerBlock[], delta: string): AnswerBlock[] => {
  const last = blocks.at(-1);
  return last?.kind === "text"
    ? blocks.with(-1, { ...last, text: last.text + delta })
    : [...blocks, { kind: "text", id: `text-${blocks.length}`, text: delta }];
};

const settleTool = (
  blocks: AnswerBlock[],
  id: string,
  output: unknown,
  isError: boolean,
): AnswerBlock[] =>
  blocks.map((block) =>
    block.kind === "tool" && block.id === id
      ? { ...block, state: isError ? "failed" : "done", output }
      : block,
  );

export const applyEvent = (thread: Thread, event: ServerEvent): Thread =>
  updateLastAnswer(thread, (answer) => {
    switch (event.type) {
      case "text":
        return { ...answer, blocks: appendText(answer.blocks, event.delta) };
      case "tool-call":
        return {
          ...answer,
          blocks: [
            ...answer.blocks,
            {
              kind: "tool",
              id: event.id,
              name: event.name,
              input: event.input,
              state: "running",
            },
          ],
        };
      case "tool-result":
        return {
          ...answer,
          blocks: settleTool(
            answer.blocks,
            event.id,
            event.output,
            event.isError,
          ),
        };
      case "view":
        return {
          ...answer,
          blocks: [
            ...answer.blocks,
            { kind: "view", id: event.id, graph: event.view.graph },
          ],
        };
      case "proposal":
        return {
          ...answer,
          blocks: [
            ...answer.blocks,
            { kind: "proposal", proposal: event.proposal },
          ],
        };
      case "done":
        return {
          ...answer,
          status: {
            state: "done",
            model: event.model,
            usage: event.usage,
            stopReason: event.stopReason,
          },
        };
      case "error":
        return {
          ...answer,
          status: { state: "failed", message: event.message },
        };
    }
  });

/** Ends a turn that stopped without its `done`: stopped, or the stream broke. */
export const failTurn = (thread: Thread, message: string): Thread =>
  updateLastAnswer(thread, (answer) => ({
    ...answer,
    status: { state: "failed", message },
  }));

/** A proposal as the server settled it, wherever the thread shows it. */
export const settleProposal = (thread: Thread, proposal: Proposal): Thread => ({
  ...thread,
  entries: thread.entries.map((entry) =>
    entry.kind === "answer"
      ? {
          ...entry,
          blocks: entry.blocks.map((block) =>
            block.kind === "proposal" && block.proposal.id === proposal.id
              ? { kind: "proposal", proposal }
              : block,
          ),
        }
      : entry,
  ),
});
