import { expect, test } from "vitest";

import { brunchSignals, type LedgerHistory } from "@hashintel/brunch-agent";

import { createBrunchContextProjection } from "../context-projection.ts";
import { createHostContextTracker, hostContextFor } from "./host-context.ts";

import type { ContextProjectionEntry } from "@flue/runtime";

const userWords = (id: string, text: string) => ({
  id,
  role: "user" as const,
  parts: [{ type: "text", text }],
});

const commit = (
  id: string,
  toolCallId: string,
  entries: unknown[],
  ids: string[],
) => ({
  id,
  role: "assistant" as const,
  parts: [
    {
      type: "dynamic-tool",
      toolName: "ledger_commit",
      toolCallId,
      state: "output-available",
      input: { entries },
      output: { status: "recorded", commitId: toolCallId, revision: 1, ids },
    },
    { type: "text", text: "Noted." },
  ],
});

/**
 * Three turns of the user's own words, each answered with a commit, then a
 * comment turn: a figure given, then corrected; a question left open.
 */
const threeTurns: LedgerHistory = {
  messages: [
    userWords("user-1", "About 45 calls an hour reach the desk."),
    commit(
      "assistant-1",
      "commit-1",
      [
        [
          "entity/create",
          {
            name: "Call arrivals",
            kind: "event",
            origin: "stated",
            status: "confirmed",
          },
        ],
        [
          "claim/create",
          {
            text: "About 45 calls an hour arrive.",
            entities: ["$0"],
            origin: "stated",
            status: "tentative",
          },
        ],
        [
          "claim/create",
          {
            text: "Unasked: how calls spread across the hour.",
            entities: [],
            origin: "inferred",
            status: "open",
          },
        ],
      ],
      ["e1", "c1", "c2"],
    ),
    userWords("user-2", "Actually it is closer to 50."),
    commit(
      "assistant-2",
      "commit-2",
      [
        [
          "claim/create",
          {
            text: "About 50 calls an hour arrive.",
            entities: ["e1"],
            origin: "stated",
            status: "confirmed",
            supersedes: ["c1"],
          },
        ],
      ],
      ["c3"],
    ),
    {
      id: "comments-1",
      role: "system" as const,
      signal: { tagName: brunchSignals.ledgerComments },
      parts: [
        {
          type: "text",
          text: JSON.stringify({
            comments: [{ id: "n1", records: ["c3"], text: "Peak only." }],
          }),
        },
      ],
    },
    userWords("user-3", "They bunch up after ten."),
  ],
};

const withFourthTurn: LedgerHistory = {
  messages: [
    ...threeTurns.messages,
    commit(
      "assistant-3",
      "commit-3",
      [
        [
          "claim/create",
          {
            text: "Calls bunch up after ten.",
            entities: ["e1"],
            origin: "stated",
            status: "confirmed",
          },
        ],
      ],
      ["c4"],
    ),
    userWords("user-4", "That is all for arrivals."),
  ],
};

const instanceId = "conversation";

/** The index just past each user message of the user's own words. */
const userTurnEnds = (history: LedgerHistory) =>
  history.messages.flatMap((message, index) =>
    message.role === "user" ? [index + 1] : [],
  );

/**
 * Drive a tracker as the agent does, one delivery at a time: the turn's first
 * request (which pins), the start hook's fill, the turn's later requests, and
 * the finish hook's refresh at the end of the response, unless `withoutFinish`
 * names the delivery whose response ended without it. Returns the user
 * messages' projected text in each request.
 */
const drive = (
  history: LedgerHistory,
  { withoutFinish }: { withoutFinish?: number } = {},
) => {
  const tracker = createHostContextTracker();
  const project = (end: number) =>
    projectedUserText(
      { messages: history.messages.slice(0, end) },
      (messageId, position) => tracker.blocks(instanceId, messageId, position),
    );
  const ends = userTurnEnds(history);
  const requests = ends.map((end, delivery) => {
    const first = project(end);
    tracker.fill(instanceId, { messages: history.messages.slice(0, end) });
    const later = project(end);
    const nextTurn = ends[delivery + 1];
    const settled = {
      messages:
        nextTurn === undefined
          ? history.messages
          : history.messages.slice(0, nextTurn - 1),
    };
    if (delivery !== withoutFinish) tracker.refresh(instanceId, settled);
    return { first, later };
  });
  return { tracker, requests };
};

const filled = (history: LedgerHistory) => {
  const tracker = createHostContextTracker();
  tracker.fill(instanceId, history);
  return (messageId: string) =>
    tracker.blocks(instanceId, messageId, { newest: false });
};

const prefixFold = (history: LedgerHistory, messageId: string) =>
  hostContextFor({
    historyBefore: {
      messages: history.messages.slice(
        0,
        history.messages.findIndex(({ id }) => id === messageId),
      ),
    },
  });

test("each user message carries the view of the Ledger before it; the first carries none", () => {
  const blocks = filled(threeTurns);
  expect(blocks("user-1")).toEqual([]);
  const [second] = blocks("user-2");
  expect(second).toContain('<ledger-view revision="1">');
  expect(second).toContain("c1 · stated, tentative · About 45 calls");
  expect(second).toContain(
    "Open questions and gaps (id · text):\nc2 · Unasked: how calls spread across the hour.",
  );
  const [third] = blocks("user-3");
  expect(third).toContain('<ledger-view revision="2">');
  expect(third).toContain("c3 · stated, confirmed · About 50 calls");
  expect(third).not.toContain("c1 · ");
  expect(blocks("comments-1")).toEqual([]);
});

test("the view pinned on a turn's first request is the prefix fold, and later requests carry it unchanged", () => {
  const { tracker, requests } = drive(withFourthTurn);
  for (const { first, later } of requests) expect(later).toEqual(first);
  for (const id of ["user-1", "user-2", "user-3", "user-4"])
    expect(tracker.blocks(instanceId, id, { newest: false })).toEqual(
      prefixFold(withFourthTurn, id),
    );
  expect(requests[1]?.first[1]?.[1]).toContain('<ledger-view revision="1">');
});

test("a fill drops the views of messages gone from the history, and keeps those of the others byte for byte", () => {
  const { tracker } = drive(withFourthTurn);
  const kept = ["user-1", "user-3", "user-4"];
  const before = kept.map((id) =>
    tracker.blocks(instanceId, id, { newest: false }),
  );
  expect(tracker.blocks(instanceId, "user-2", { newest: false })).not.toEqual(
    [],
  );
  tracker.fill(instanceId, {
    messages: withFourthTurn.messages.filter(({ id }) => id !== "user-2"),
  });
  expect(tracker.blocks(instanceId, "user-2", { newest: false })).toEqual([]);
  expect(
    kept.map((id) => tracker.blocks(instanceId, id, { newest: false })),
  ).toEqual(before);
});

test("a fresh cache gives the same blocks, byte for byte, as one filled turn by turn", () => {
  const { tracker } = drive(threeTurns);
  const fresh = filled(threeTurns);
  for (const id of ["user-1", "user-2", "user-3"])
    expect(tracker.blocks(instanceId, id, { newest: false })).toEqual(
      fresh(id),
    );
});

test("after a response that ended without refreshing, the next turn's first request carries a stale view and its later requests the true one", () => {
  const { requests } = drive(withFourthTurn, { withoutFinish: 1 });
  const third = requests[2];
  expect(third?.first[2]?.[1]).toContain('<ledger-view revision="1">');
  expect(third?.later[2]?.[1]).toContain('<ledger-view revision="2">');
  expect(third?.later.slice(0, 2)).toEqual(third?.first.slice(0, 2));
  expect(requests[3]?.first).toEqual(requests[3]?.later);
});

test("every block is the seam's result for the history before its message", () => {
  const blocks = filled(withFourthTurn);
  const userIds = withFourthTurn.messages.flatMap(({ id, role }) =>
    role === "user" ? [id] : [],
  );
  expect(userIds.map(blocks)).toEqual(
    userIds.map((id) => prefixFold(withFourthTurn, id)),
  );
});
const entriesOf = (history: LedgerHistory): ContextProjectionEntry[] =>
  history.messages.map((message) =>
    message.role === "user"
      ? {
          id: message.id,
          message: {
            role: "user",
            content: (message.parts[0] as { text: string }).text,
            timestamp: 0,
          },
        }
      : message.role === "system"
        ? {
            id: message.id,
            message: {
              role: "signal",
              type: brunchSignals.ledgerComments,
              tagName: brunchSignals.ledgerComments,
              content: "{}",
            },
          }
        : {
            id: message.id,
            message: {
              role: "assistant",
              content: [{ type: "text", text: "Noted." }],
              api: "openai-responses",
              provider: "openai",
              model: "test",
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: {
                  input: 0,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  total: 0,
                },
              },
              stopReason: "stop",
              timestamp: 0,
            },
          },
  );

const projectedUserText = (
  history: LedgerHistory,
  hostContext:
    | ((messageId: string, position: { newest: boolean }) => readonly string[])
    | undefined,
) =>
  createBrunchContextProjection(hostContext ? { hostContext } : {})(
    entriesOf(history),
  ).flatMap(({ id, message }) =>
    message.role === "user" && typeof message.content === "string"
      ? [[id, message.content] as const]
      : [],
  );

test("after a fourth turn, the first three user messages project unchanged, byte for byte", () => {
  const { requests } = drive(withFourthTurn);
  const third = requests[2]?.later ?? [];
  const fourth = requests[3]?.first ?? [];
  expect(fourth.slice(0, 3)).toEqual(third);
  expect(third[0]).toEqual([
    "user-1",
    "About 45 calls an hour reach the desk.",
  ]);
  expect(third[1]?.[1]).toMatch(
    /^Actually it is closer to 50\.\n\n<ledger-view revision="1">\n/,
  );
  expect(fourth[3]?.[1]).toContain('<ledger-view revision="3">');
});

test("a message with no view pinned or filled, or with the view off, projects without a block", () => {
  const off = projectedUserText(threeTurns, undefined);
  expect(off.map(([, text]) => text)).toEqual([
    "About 45 calls an hour reach the desk.",
    "Actually it is closer to 50.",
    "They bunch up after ten.",
  ]);
  const empty = createHostContextTracker();
  expect(
    projectedUserText(threeTurns, (messageId, position) =>
      empty.blocks(instanceId, messageId, position),
    ),
  ).toEqual(off);
});

test("only the newest user message takes the pending view; earlier ones without a view stay bare", () => {
  const tracker = createHostContextTracker();
  tracker.refresh(instanceId, {
    messages: withFourthTurn.messages.slice(0, -1),
  });
  const projected = projectedUserText(withFourthTurn, (messageId, position) =>
    tracker.blocks(instanceId, messageId, position),
  );
  expect(projected.slice(0, 3)).toEqual(
    projectedUserText(threeTurns, undefined),
  );
  expect(projected[3]?.[1]).toContain('<ledger-view revision="3">');
});
