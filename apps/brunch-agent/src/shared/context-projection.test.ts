import assert from "node:assert/strict";

import { expect, test } from "vitest";

import {
  brunchSignals,
  brunchTools,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";

import {
  createBrunchContextProjection,
  projectBrunchContext,
} from "./context-projection";

import type { ContextProjectionEntry } from "@flue/runtime";

const sidecar = {
  observation: { binding: "private-binding", sha256: "private-hash" },
};
const canonical = { definition: { places: [] }, title: "Queue" };

const entries = (): ContextProjectionEntry[] => [
  {
    id: "user",
    message: { role: "user", content: "We hold stock." },
  },
  {
    id: "read",
    message: {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "getLatestNetDefinition",
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            brunchBrowserResult: true,
            output: canonical,
            metadata: sidecar,
          }),
        },
      ],
    },
  },
  {
    id: "doc",
    message: {
      role: "toolResult",
      toolCallId: "doc-1",
      toolName: "readPetrinautDoc",
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            brunchBrowserResult: true,
            output: "Petrinaut guide",
            metadata: sidecar,
          }),
        },
      ],
    },
  },
];

test("projects in-band canonical output without exposing host sidecars or altering Flue history", () => {
  const input = entries();
  const projected = projectBrunchContext(input);
  assert.deepEqual(
    projected.map(({ message }) =>
      message.role === "toolResult" ? message.content : undefined,
    ),
    [
      undefined,
      [{ type: "text", text: JSON.stringify(canonical) }],
      [{ type: "text", text: JSON.stringify("Petrinaut guide") }],
    ],
  );
  assert(JSON.stringify(input).includes("private-binding"));
  assert(!JSON.stringify(projected).includes("private-binding"));
  assert(!JSON.stringify(projected).includes("brunchBrowserResult"));
});

const hashRead = (output: unknown): ContextProjectionEntry => ({
  id: "hash-read",
  message: {
    role: "toolResult",
    toolCallId: "h1",
    toolName: brunchTools.hashQueryEntities,
    isError: false,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          brunchBrowserResult: true,
          output,
          metadata: sidecar,
        }),
      },
    ],
  },
});

const contentOf = (entry: ContextProjectionEntry | undefined) =>
  entry?.message.role === "toolResult" && entry.message.content;

test("a failed read of a text-result tool reaches the model as its error and note in JSON", () => {
  const failure = {
    error: "Response not successful: GraphQL error",
    note: "The read failed; the document is unchanged.",
  };
  const [projected] = projectBrunchContext([hashRead(failure)]);
  expect(contentOf(projected)).toEqual([
    { type: "text", text: JSON.stringify(failure) },
  ]);
});

test("user messages and server tool results pass through unchanged", () => {
  const ledger: ContextProjectionEntry = {
    id: "ledger",
    message: {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "ledger_commit",
      isError: false,
      content: [{ type: "text", text: JSON.stringify({ status: "recorded" }) }],
    },
  };
  const input = [entries()[0]!, ledger];
  expect(projectBrunchContext(input)).toEqual(input);
});

test("shows the model each user turn as it would read without submission context", () => {
  const submissionContext = {
    interviewBudget: {
      level: "quick",
      questionCap: 3,
      asked: 1,
      remaining: 2,
    },
    words: ["RelayDesk"],
  };
  const diagnosed = petrinautContextualUserMessageBody({
    userText: "Two suppliers.",
    diagnosticsContext: "Selected: Supplier A",
  });
  const input: ContextProjectionEntry[] = [
    {
      id: "budgeted",
      message: {
        role: "user",
        content: petrinautContextualUserMessageBody({
          userText: "We hold stock.",
          diagnosticsContext: "",
          submissionContext,
        }),
      },
    },
    {
      id: "budgeted-diagnosed",
      message: {
        role: "user",
        content: [
          {
            type: "text",
            text: petrinautContextualUserMessageBody({
              userText: "Two suppliers.",
              diagnosticsContext: "Selected: Supplier A",
              submissionContext,
            }),
          },
        ],
      },
    },
    { id: "diagnosed", message: { role: "user", content: diagnosed } },
  ];
  const projected = projectBrunchContext(input);
  expect(projected.map(({ message }) => message)).toEqual([
    { role: "user", content: "We hold stock." },
    { role: "user", content: [{ type: "text", text: diagnosed }] },
    { role: "user", content: diagnosed },
  ]);
  expect(JSON.stringify(projected)).not.toContain("interviewBudget");
  expect(JSON.stringify(projected)).not.toContain("RelayDesk");
});

// Runtime wiring (opt-in per agent, exact compaction slices, canonical
// history) is exercised through the real agent loop in
// test/flue-runtime-contracts.test.ts, not through a private runtime chunk.

// --- Which change results show the net read back ----------------------------

const netEnvelope = (output: unknown, metadata: object) => ({
  brunchBrowserResult: true,
  output,
  metadata,
});

const netResult = (
  id: string,
  toolName: string,
  metadata: object,
): ContextProjectionEntry => ({
  id,
  message: {
    role: "toolResult",
    toolCallId: id,
    toolName,
    isError: false,
    content: [
      {
        type: "text",
        text: JSON.stringify(netEnvelope({ id }, metadata)),
      },
    ],
  },
});

/** A change that produced a revision and carries the net read back. */
const change = (id: string) =>
  netResult(id, "addPlace", {
    documentRevision: { before: "r0", after: `after-${id}` },
    readBack: { places: [id] },
  });

/** A change whose result carries no read-back, as from an older website build. */
const changeWithoutReadBack = (id: string) =>
  netResult(id, "addPlace", {
    documentRevision: { before: "r0", after: `after-${id}` },
  });

const netRead = (id: string) =>
  netResult(id, "readNetStructure", { documentRevision: { before: "r0" } });

const user = (id: string): ContextProjectionEntry => ({
  id,
  message: { role: "user", content: id },
});

const signal = (id: string, type: string): ContextProjectionEntry => ({
  id,
  message: { role: "signal", type, tagName: type, content: id },
});

let callsMade = 0;
/** The assistant message whose tool calls the following results answer. */
const calls = (): ContextProjectionEntry =>
  ({
    id: `calls-${++callsMade}`,
    message: { role: "assistant", content: [] },
  }) as unknown as ContextProjectionEntry;

const replyText = (id: string): ContextProjectionEntry =>
  ({
    id,
    message: { role: "assistant", content: [{ type: "text", text: id }] },
  }) as unknown as ContextProjectionEntry;

/** Ids of the entries whose projected result shows `netAfterChanges`. */
const shownIds = (input: readonly ContextProjectionEntry[]) =>
  projectBrunchContext(input).flatMap(({ id, message }) => {
    if (message.role !== "toolResult") return [];
    const [part] = message.content;
    if (part?.type !== "text") return [];
    const parsed: unknown = JSON.parse(part.text);
    return typeof parsed === "object" &&
      parsed !== null &&
      "netAfterChanges" in parsed
      ? [id]
      : [];
  });

test("the current turn's change steps each show the net after their change", () => {
  const observed: string[][] = [];
  const input = [user("u1"), calls(), change("a1"), calls(), change("a2")];
  const projected = createBrunchContextProjection({
    observe: (entries) => observed.push(entries.map(({ id }) => id)),
  })(input);
  expect(observed).toEqual([input.map(({ id }) => id)]);
  expect(contentOf(projected[4])).toEqual([
    {
      type: "text",
      text: JSON.stringify({
        output: { id: "a2" },
        netAfterChanges: { places: ["a2"] },
      }),
    },
  ]);
  expect(shownIds(input)).toEqual(["a1", "a2"]);
});

test("a change that is not its step's last net result is bare", () => {
  expect(shownIds([user("u1"), calls(), change("a1"), change("a2")])).toEqual([
    "a2",
  ]);
});

test("a net read in a later step of the same turn leaves the earlier read-back in place", () => {
  expect(
    shownIds([user("u1"), calls(), change("a1"), calls(), netRead("r1")]),
  ).toEqual(["a1"]);
});

test("a net read later in the same step leaves that step with no carrier", () => {
  expect(shownIds([user("u1"), calls(), change("a1"), netRead("r1")])).toEqual(
    [],
  );
});

test("after a new user message, an earlier turn keeps only its last net result's read-back", () => {
  expect(
    shownIds([
      user("u1"),
      calls(),
      change("a1"),
      calls(),
      change("a2"),
      replyText("done"),
      user("u2"),
      calls(),
      change("b1"),
    ]),
  ).toEqual(["a2", "b1"]);
});

test("an earlier turn whose last net result is a read keeps no read-back", () => {
  expect(
    shownIds([
      user("u1"),
      calls(),
      change("a1"),
      calls(),
      netRead("r1"),
      user("u2"),
    ]),
  ).toEqual([]);
});

test("a turn of Ledger comments starts a turn, and another signal does not", () => {
  const turn = [user("u1"), calls(), change("a1"), calls(), change("a2")];
  expect(
    shownIds([...turn, signal("comments", brunchSignals.ledgerComments)]),
  ).toEqual(["a2"]);
  expect(shownIds([...turn, signal("narration", "instructions")])).toEqual([
    "a1",
    "a2",
  ]);
});

test("a change without a read-back is never a carrier, and an earlier result of its step can be", () => {
  const turn = [user("u1"), calls(), change("a1"), changeWithoutReadBack("a2")];
  expect(shownIds(turn)).toEqual(["a1"]);
  expect(shownIds([...turn, user("u2")])).toEqual(["a1"]);
});

test("an entry's projection changes only at a turn start, and only for the carriers the earlier turn drops", () => {
  // Turn starts, each with the ids whose read-back it strips: the turn
  // before's carriers other than its last net result.
  const strips = new Map<string, string[]>([
    ["u1", []],
    ["u2", ["a1", "a3"]],
    ["u3", ["b1"]],
    ["comments", []],
  ]);
  const conversation: ContextProjectionEntry[][] = [
    [user("u1")],
    [calls(), change("a1")],
    [calls(), change("a2"), change("a3")],
    [calls(), netRead("r1")],
    [calls(), change("a4")],
    [replyText("t1"), user("u2")],
    [calls(), change("b1")],
    [calls(), netRead("r2")],
    [replyText("t2"), user("u3")],
    [calls(), entries()[2]!],
    [replyText("t3"), signal("comments", brunchSignals.ledgerComments)],
    [calls(), change("d1")],
    [signal("narration", "instructions"), calls(), change("d2")],
  ];
  // Each prefix ends where a request can be sent: after a user message or
  // a Ledger-comments turn, or after a complete step.
  const prefixes = conversation.map((_, index) =>
    conversation.slice(0, index + 1).flat(),
  );
  const projections = prefixes.map((prefix) => projectBrunchContext(prefix));
  for (let i = 1; i < prefixes.length; i++) {
    const before = projections[i - 1]!;
    const after = projections[i]!;
    const added = prefixes[i]!.slice(before.length);
    const turnStart = added.find(({ id }) => strips.has(id));
    const changed = before.flatMap((entry, index) =>
      JSON.stringify(entry.message) === JSON.stringify(after[index]?.message)
        ? []
        : [entry.id],
    );
    expect(changed).toEqual(turnStart ? strips.get(turnStart.id) : []);
    for (const id of changed) expect(shownIds(prefixes[i - 1]!)).toContain(id);
  }
  expect(shownIds(prefixes.at(-1)!)).toEqual(["a4", "d1", "d2"]);
});
