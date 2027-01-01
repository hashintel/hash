/**
 * The Ledger's facts and history over constructed records: each placed send's submission, the shared history shape the
 * Brunch library folds, and a call's arguments read and judged as `ledger_commit` takes them. Storage, the tools' runs
 * and their public rows are proved in the integration tests.
 */
import {
  type EntryId,
  type EntryRecord,
  type JsonObject,
  ROOT_CONVERSATION_ID,
  type SubmissionRecord,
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
  readLedgerFacts,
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
  results: [],
};

test("recorded commits fold in entry and call order, anchored to their sends", () => {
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

test("a placed send without its submission, or whose submission has another request ID, fails the read", async () => {
  const placed = {
    id: 2,
    kind: "hash-agent.user",
    data: { clientDeliveryKey: "k" },
    model: [{ role: "user", content: "A dryer.", timestamp: 0 }],
  } as unknown as EntryRecord;
  const factsWith = (submissions: readonly Record<string, unknown>[]) =>
    readLedgerFacts(
      {
        ledgerEntries: () => Promise.resolve([{ entry: placed }]),
        inputSubmissions: () =>
          Promise.resolve(submissions as unknown as SubmissionRecord[]),
      },
      ROOT_CONVERSATION_ID,
    );
  const submission = { id: 1, entry: 2, requestId: "hash-agent.submit:k" };
  expect((await factsWith([submission])).users).toEqual([
    { entryId: 2, submissionId: 1, text: "A dryer." },
  ]);
  const failure = "User entry 2 is no submission's placed send.";
  await expect(factsWith([])).rejects.toThrow(failure);
  await expect(
    factsWith([{ ...submission, requestId: "hash-agent.submit:other" }]),
  ).rejects.toThrow(failure);
});
