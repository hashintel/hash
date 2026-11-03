import { describe, expect, it } from "vitest";

import {
  applyEvent,
  ask,
  emptyThread,
  failTurn,
  isRunning,
  settleProposal,
  type Thread,
} from "./thread";

import type { Proposal, ServerEvent } from "./protocol";

const usage = {
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

const proposal: Proposal = {
  id: "p1",
  path: "docs/a.md",
  before: "a\n",
  after: "b\n",
  reason: "fix",
  status: "open",
};

const run = (thread: Thread, events: ServerEvent[]): Thread =>
  events.reduce(applyEvent, thread);

const answerOf = (thread: Thread) => {
  const last = thread.entries.at(-1);
  if (last?.kind !== "answer") {
    throw new Error("the last entry should be an answer");
  }
  return last;
};

describe("thread", () => {
  it("builds an answer from text, a tool step and a done", () => {
    const thread = run(ask(emptyThread, "why?", "t1"), [
      {
        type: "tool-call",
        id: "c1",
        name: "search_docs",
        input: { query: "x" },
      },
      { type: "text", delta: "Because " },
      { type: "text", delta: "of [a#b]." },
      {
        type: "tool-result",
        id: "c1",
        name: "search_docs",
        output: [],
        isError: false,
      },
    ]);
    expect(isRunning(thread)).toBe(true);
    expect(answerOf(thread).blocks).toEqual([
      {
        kind: "tool",
        id: "c1",
        name: "search_docs",
        input: { query: "x" },
        state: "done",
        output: [],
      },
      { kind: "text", id: "text-1", text: "Because of [a#b]." },
    ]);
    const done = applyEvent(thread, {
      type: "done",
      model: "offline/search",
      stopReason: "end",
      usage,
    });
    expect(isRunning(done)).toBe(false);
    expect(answerOf(done).status).toEqual({
      state: "done",
      model: "offline/search",
      usage,
      stopReason: "end",
    });
  });

  it("ignores events once the answer has ended", () => {
    const failed = failTurn(ask(emptyThread, "q", "t1"), "Stopped");
    expect(applyEvent(failed, { type: "text", delta: "late" })).toBe(failed);
  });

  it("marks a failed tool and a server error", () => {
    const thread = run(ask(emptyThread, "q", "t1"), [
      { type: "tool-call", id: "c1", name: "read_page", input: {} },
      {
        type: "tool-result",
        id: "c1",
        name: "read_page",
        output: { error: "no page" },
        isError: true,
      },
      { type: "error", message: "401 invalid key" },
    ]);
    const answer = answerOf(thread);
    expect(answer.blocks[0]).toMatchObject({ state: "failed" });
    expect(answer.status).toEqual({
      state: "failed",
      message: "401 invalid key",
    });
  });

  it("settles a proposal where it was shown", () => {
    const thread = run(ask(emptyThread, "q", "t1"), [
      { type: "proposal", proposal },
    ]);
    const settled = settleProposal(thread, { ...proposal, status: "accepted" });
    expect(answerOf(settled).blocks).toEqual([
      { kind: "proposal", proposal: { ...proposal, status: "accepted" } },
    ]);
  });
});
