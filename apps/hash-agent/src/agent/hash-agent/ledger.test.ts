/**
 * The Ledger's history and closing rules over constructed facts: the shared history shape the Brunch library folds,
 * cut as it stood before an issuing entry; a call's arguments read and judged as `ledger_commit` takes them; and
 * whether an exchange has replied. Storage, the tools' runs and their public rows are proved in the integration tests.
 */
import {
  type EntryId,
  type JsonObject,
  type TaskId,
} from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import {
  droppedKindsNote,
  foldCommits,
  prepareAppend,
} from "@hashintel/brunch-agent";

import {
  type LedgerFacts,
  ledgerHistoryOf,
  prepareLedgerAppend,
  repliedInExchange,
} from "./ledger.ts";

const entry = (id: number) => id as EntryId;
const task = (id: number) => id as TaskId;

const dryer = {
  entries: [
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ],
} as const;

/** A recorded commit's facts, its receipt as `prepareAppend` gave it over `facts`. */
const recorded = (
  facts: LedgerFacts,
  taskId: number,
  assistantId: number,
  input: JsonObject = dryer as unknown as JsonObject,
): LedgerFacts => {
  const own = { taskId: task(taskId), assistantId: entry(assistantId), input };
  const output = prepareAppend({
    history: ledgerHistoryOf(facts, { own }),
    toolCallId: `tool:${taskId}`,
    entries: prepareLedgerAppend(input).entries,
  });
  return {
    ...facts,
    results: [
      ...facts.results,
      { ...own, output: output as unknown as JsonObject },
    ],
  };
};

const opened: LedgerFacts = {
  users: [{ entryId: entry(1), submissionId: 1, text: "A dryer." }],
  assistants: [],
  results: [],
};

test("recorded commits fold in entry and call order, anchored to their sends; a cut before an issuing entry leaves out its whole batch", () => {
  // Two calls of one assistant entry (2), stored out of task order, then a later exchange's commit (5).
  let facts = recorded(opened, 3, 2);
  facts = recorded(facts, 4, 2);
  facts = {
    ...facts,
    users: [
      ...facts.users,
      { entryId: entry(5), submissionId: 7, text: "More." },
    ],
  };
  facts = recorded(facts, 7, 6);
  facts = { ...facts, results: facts.results.toReversed() };

  const history = ledgerHistoryOf(facts);
  expect(history.messages.map(({ id, role }) => [id, role])).toEqual([
    ["send:1", "user"],
    ["assistant:2", "assistant"],
    ["send:7", "user"],
    ["assistant:6", "assistant"],
  ]);
  expect(
    history.messages[1]?.parts.map(
      (part) => (part as { toolCallId: string }).toolCallId,
    ),
  ).toEqual(["tool:3", "tool:4"]);
  const current = foldCommits(history);
  expect(current.revision).toBe(3);
  expect(current.rejected).toEqual([]);
  expect(
    current.state.entities.map(({ address, turn }) => [address, turn]),
  ).toEqual([
    ["e1", "send:1"],
    ["e2", "send:1"],
    ["e3", "send:7"],
  ]);

  // As it stood when entry 6 was issued: without its batch, its send included.
  expect(
    foldCommits(ledgerHistoryOf(facts, { before: entry(6) })).revision,
  ).toBe(2);
  // As it stood when entry 2 was issued: no commit at all.
  expect(
    foldCommits(ledgerHistoryOf(facts, { before: entry(2) })).revision,
  ).toBe(0);
});

test("the running call is last of its entry, after its settled siblings, and receives the next IDs", () => {
  const facts = recorded(opened, 3, 2);
  const receipt = prepareAppend({
    history: ledgerHistoryOf(facts, {
      own: {
        taskId: task(4),
        assistantId: entry(2),
        input: dryer as unknown as JsonObject,
      },
    }),
    toolCallId: "tool:4",
    entries: prepareLedgerAppend(dryer).entries,
  });
  expect(receipt).toMatchObject({
    status: "recorded",
    commitId: "tool:4",
    revision: 2,
    ids: ["e2"],
  });
});

test("an empty recorded batch still takes a revision, as the library folds it", () => {
  const facts = recorded(opened, 3, 2, { entries: [] });
  expect(facts.results[0]?.output).toMatchObject({
    status: "recorded",
    revision: 1,
  });
  expect(foldCommits(ledgerHistoryOf(facts)).revision).toBe(1);
});

test("a call's arguments drop a net element address's kind before the shared schema judges them; a wrong route's payload is refused by its own fields", () => {
  const withKind = {
    entries: [
      [
        "reflection/create",
        {
          text: "The place is the dryer.",
          netElements: [{ kind: "place", id: "p-dryer" }],
        },
      ],
    ],
  };
  expect(prepareLedgerAppend(withKind)).toEqual({
    entries: [
      [
        "reflection/create",
        { text: "The place is the dryer.", netElements: [{ id: "p-dryer" }] },
      ],
    ],
  });
  // The model's own arguments are left unchanged.
  expect(withKind.entries[0]?.[1]).toMatchObject({
    netElements: [{ kind: "place", id: "p-dryer" }],
  });
  expect(droppedKindsNote(1)).toBe(
    "Ignored the kind on 1 net element address: an address names its element by ID alone, so give only the ID.",
  );

  expect(() =>
    prepareLedgerAppend({
      entries: [["claim/create", { name: "Dryer", kind: "resource" }]],
    }),
  ).toThrow(/at entries\.0\.1/);

  expect(() =>
    prepareLedgerAppend({
      entries: [["entity/create", { name: "Bad\u0000", kind: "resource" }]],
    }),
  ).toThrow(/well-formed text without NUL at entries\.0\.1\.name/);
  expect(() =>
    prepareLedgerAppend({
      entries: [["entity/create", { name: "Bad\ud800", kind: "resource" }]],
    }),
  ).toThrow(/well-formed text without NUL at entries\.0\.1\.name/);
  expect(() =>
    prepareLedgerAppend({
      entries: [["entity/create", { ["bad\u0000key"]: "x" }]],
    }),
  ).toThrow(/well-formed field name without NUL at entries\.0\.1/);
  expect(() =>
    prepareLedgerAppend({
      entries: [["entity/create", { ["bad\ud800key"]: "x" }]],
    }),
  ).toThrow(/well-formed field name without NUL at entries\.0\.1/);
});

test("an exchange has replied once an assistant entry since its send, up to the issuing one, holds visible text", () => {
  const facts: LedgerFacts = {
    users: [
      { entryId: entry(1), submissionId: 1, text: "One." },
      { entryId: entry(4), submissionId: 2, text: "Two." },
    ],
    assistants: [
      { entryId: entry(2), replied: true },
      { entryId: entry(3), replied: false },
      { entryId: entry(5), replied: false },
      { entryId: entry(6), replied: true },
      { entryId: entry(7), replied: false },
    ],
    results: [],
  };
  expect(repliedInExchange(facts, entry(3))).toBe(true);
  // A reply before the latest send is another exchange's.
  expect(repliedInExchange(facts, entry(5))).toBe(false);
  expect(repliedInExchange(facts, entry(6))).toBe(true);
  expect(repliedInExchange(facts, entry(7))).toBe(true);
});
