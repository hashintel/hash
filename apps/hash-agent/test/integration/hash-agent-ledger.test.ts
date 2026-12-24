/**
 * HASH's Ledger tools through the real boundaries of `hash-agent-fixture.ts`: the production server over TCP, Pi
 * Durable's Harness and its tool tasks, and the Postgres storage the runtime role only reads and writes rows of, with
 * a scripted provider. The Ledger is read back from Postgres alone (`readLedger` over a read-only Harness's commit),
 * current and as it stood at an issuing entry; a server in its own process (`hash-agent-crash-child.ts`), killed
 * mid-commit, loses its writer for real.
 */
import {
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  type ConversationId,
  type EntryId,
  type JsonObject,
} from "@earendil-works/pi-durable";
import { expect, test, vi } from "vitest";

import { droppedKindsNote, foldCommits } from "@hashintel/brunch-agent";

import {
  ledgerCommit,
  ledgerHistoryOf,
  type LedgerSnapshotReads,
  prepareLedgerAppend,
  readLedgerFacts,
} from "../../src/agent/hash-agent/ledger.ts";
import {
  type PublicConversation,
  type PublicMessage,
} from "../../src/server/public-conversation.ts";
import {
  abort,
  aliceIn,
  claimElsewhere,
  crashAt,
  escaped,
  gatedPool,
  keyOf,
  observe,
  observedFrame,
  poolIsIdle,
  readStored,
  runtimePool,
  schema,
  scriptedProvider,
  send,
  serveErrors,
  settledFrame,
  setUpHashAgentFixture,
  startServer,
  storedToolTasks,
  submit,
  textOf,
  toolResultsOf,
  toolRows,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";

import type { HashAgentServer } from "../../src/server/server.ts";

setUpHashAgentFixture();

const partsOf = (row: PublicMessage | undefined) => {
  const [call, result] = row?.parts ?? [];
  if (call?.type !== "toolCall" || result?.type !== "toolResult") {
    throw new Error("Not a completed tool row.");
  }
  return { call, result };
};

const answerTexts = (record: PublicConversation) =>
  record.messages
    .filter(({ id }) => id.startsWith("answer:"))
    .map(({ parts }) => textOf(parts).text);

/** `key`'s stored `ledger_commit` results, oldest first, as Postgres holds them. */
const storedCommits = async (key: string) =>
  (
    await runtimePool().query<{
      id: string;
      by_task_id: string;
      record: string;
    }>(
      `SELECT e.id, e.by_task_id, e.record
        FROM "${schema}".entries e JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 AND e.kind = 'pi.tool-result'
        ORDER BY e.id`,
      [key],
    )
  ).rows.flatMap((row) => {
    const entry = JSON.parse(row.record) as {
      model?: [
        {
          role?: string;
          toolName?: string;
          isError?: boolean;
          details?: { input: JsonObject; output: JsonObject };
        },
      ];
    };
    const result = entry.model?.[0];
    if (result?.role !== "toolResult" || result.toolName !== "ledger_commit") {
      return [];
    }
    return [
      {
        taskId: Number(row.by_task_id),
        isError: result.isError === true,
        details: result.details,
      },
    ];
  });

/** `key`'s assistant entries, oldest first. */
const assistantEntries = async (key: string) =>
  (
    await runtimePool().query<{ id: string }>(
      `SELECT e.id FROM "${schema}".entries e JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 AND e.kind = 'pi.assistant' ORDER BY e.id`,
      [key],
    )
  ).rows.map(({ id }) => Number(id) as EntryId);

const readLedger = async (
  reads: LedgerSnapshotReads,
  conversationId: ConversationId,
  options: { readonly before?: EntryId } = {},
) =>
  foldCommits(
    ledgerHistoryOf(
      await readLedgerFacts(reads, conversationId, options),
      options,
    ),
  );

/** The Ledger's revision as Postgres holds it: current, or as it stood before the entry `before`. */
const revisionOf = async (key: string, before?: EntryId) =>
  readStored(key, async (snapshot, rootId) => {
    const folded = await readLedger(
      snapshot,
      rootId,
      before === undefined ? {} : { before },
    );
    return folded.revision;
  });

/** The newest entry the fold as it stood before `before` reads: the cut is the storage read's, not only the fold's. */
const newestEntryRead = async (key: string, before: EntryId) =>
  readStored(key, async (snapshot, rootId) => {
    let newest = 0;
    await readLedger(
      {
        ledgerEntries: async (conversationId, kinds, cut) => {
          const items = await snapshot.ledgerEntries(
            conversationId,
            kinds,
            cut,
          );
          for (const { entry } of items) {
            newest = Math.max(newest, entry.id);
          }
          return items;
        },
        submissions: (conversationId) => snapshot.submissions(conversationId),
      },
      rootId,
      { before },
    );
    return newest;
  });

const dryer = {
  entries: [
    ["entity/create", { name: "Dryer", kind: "resource" }],
    [
      "reflection/create",
      {
        text: "The place is the dryer.",
        netElements: [{ kind: "place", id: "p-dryer" }],
        entities: ["$0"],
      },
    ],
  ],
} as const satisfies JsonObject;

const oneDryer = {
  entries: [
    [
      "claim/create",
      { text: "One dryer serves every batch.", entities: ["e1"] },
    ],
  ],
  endTurn: true,
} as const satisfies JsonObject;

const nothing = { entries: [], endTurn: true } as const satisfies JsonObject;

const commit = (input: JsonObject, id: string) =>
  fauxToolCall("ledger_commit", input, { id });

test("ledger turns record, query and close from native results: receipts, refusals, invalid routes and closings, shown whole and folded from Postgres alone, current and as of an issuing entry", async () => {
  const scripted = scriptedProvider();
  scripted.script([
    // First exchange: a reply, then commit, query and a closing commit in one batch. The query never terminates, so
    // the round goes on; a textless closing commit then ends it, repairing no refusal: its answer is empty.
    scripted.step(
      [
        fauxText("Noted the dryer."),
        commit(dryer, "call-1"),
        fauxToolCall("ledger_query", {}, { id: "call-2" }),
        commit(oneDryer, "call-3"),
      ],
      { tools: true },
    ),
    scripted.step([commit(nothing, "call-4")], { tools: true }),
    // Second exchange, its provider IDs repeating the first's: a refused commit, a wrong route's payload, and a
    // closing commit before any reply, none of which end the run.
    scripted.step(
      [
        commit(
          {
            entries: [
              ["claim/create", { text: "Unknown.", entities: ["e99"] }],
            ],
            endTurn: true,
          },
          "call-1",
        ),
      ],
      { tools: true },
    ),
    scripted.step(
      [
        commit(
          { entries: [["claim/create", { name: "Dryer", kind: "resource" }]] },
          "call-2",
        ),
      ],
      { tools: true },
    ),
    scripted.step(
      [
        fauxText("   "),
        commit(
          {
            entries: [["entity/create", { name: "Batch", kind: "resource" }]],
            endTurn: true,
          },
          "call-3",
        ),
      ],
      { tools: true },
    ),
    scripted.step("Second done."),
    // Third exchange: a reply and its closing commit in one round.
    scripted.step([fauxText("Third reply."), commit(nothing, "call-1")], {
      tools: true,
    }),
    // Fourth exchange: an answer with no text at all.
    scripted.step([]),
  ]);
  const conversationId = "ledger-turns";
  const key = keyOf(conversationId);
  const alice = aliceIn(conversationId);
  const shown = await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const watching = await observe(server, alice);
      try {
        const first = await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 1,
        );
        // The closing commit ended the run: no third request.
        expect(scripted.requests).toHaveLength(2);
        const [recordedDryer, queried, recordedClaim] = toolResultsOf(
          scripted.requests[1],
        );
        expect(recordedDryer).toMatchObject({
          toolName: "ledger_commit",
          isError: false,
          parsed: {
            status: "recorded",
            revision: 1,
            ids: ["e1", "r1"],
            notes: expect.arrayContaining([droppedKindsNote(1)]) as unknown,
          },
        });
        // The query sees its earlier sibling, not its later one.
        expect(queried).toMatchObject({
          toolName: "ledger_query",
          isError: false,
          parsed: {
            revision: 1,
            rejected: [],
            map: expect.stringContaining("Dryer") as string,
          },
        });
        expect(recordedClaim?.parsed).toMatchObject({
          status: "recorded",
          revision: 2,
          ids: ["c1"],
        });

        // Four rows, each named by its task; a commit's row shows its validated input and whole receipt, whose commit
        // ID is the row's. The textless closing answer repaired no refused closing, so it shows its own empty text.
        const rows = toolRows(first.record);
        expect(rows.map((row) => partsOf(row).call.toolName)).toEqual([
          "ledger_commit",
          "ledger_query",
          "ledger_commit",
          "ledger_commit",
        ]);
        const [dryerRow, queryRow, claimRow, closingRow] = rows.map(partsOf);
        expect(dryerRow?.call.input).toEqual(prepareLedgerAppend(dryer));
        expect(JSON.stringify(dryerRow?.call.input)).not.toContain('"place"');
        expect(dryerRow?.result).toEqual({
          type: "toolResult",
          toolCallId: dryerRow?.call.toolCallId,
          isError: false,
          output: recordedDryer?.parsed,
        });
        expect(dryerRow?.result.output?.commitId).toBe(
          dryerRow?.call.toolCallId,
        );
        expect(claimRow?.result.output?.commitId).toBe(
          claimRow?.call.toolCallId,
        );
        expect(closingRow?.result.output).toMatchObject({
          status: "recorded",
          revision: 3,
          ids: [],
        });
        expect(queryRow?.call.input).toEqual({});
        expect(queryRow?.result).toEqual({
          type: "toolResult",
          toolCallId: queryRow?.call.toolCallId,
          isError: false,
        });
        expect(answerTexts(first.record)).toEqual(["Noted the dryer."]);
        expect(watching.received()).not.toContain("call-1");

        expect(
          (await submit(server, { ...alice, body: send("second") })).status,
        ).toBe(200);
        await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 2,
        );
        expect(scripted.requests).toHaveLength(6);
        // Refused in the model's terms, with nothing recorded.
        expect(toolResultsOf(scripted.requests[3]).slice(-1)).toMatchObject([
          {
            toolName: "ledger_commit",
            isError: false,
            parsed: { status: "refused", applied: false, revision: 3 },
          },
        ]);
        // A payload of another route never runs: the model is told which fields its route got wrong.
        const [invalid] = toolResultsOf(scripted.requests[4]).slice(-1);
        expect(invalid).toMatchObject({
          toolName: "ledger_commit",
          isError: true,
        });
        expect(invalid?.text).toMatch(/entries\.0\.1/u);
        // Recorded, but with no reply in the exchange: the run went on.
        expect(toolResultsOf(scripted.requests[5]).slice(-1)).toMatchObject([
          {
            toolName: "ledger_commit",
            isError: false,
            parsed: { status: "recorded", revision: 4, ids: ["e2"] },
          },
        ]);

        expect(
          (await submit(server, { ...alice, body: send("third") })).status,
        ).toBe(200);
        await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 3,
        );
        expect(scripted.requests).toHaveLength(7);
        expect(
          (await submit(server, { ...alice, body: send("fourth") })).status,
        ).toBe(200);
        const last = await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 4,
        );
        expect(scripted.requests).toHaveLength(8);
        expect(answerTexts(last.record)).toEqual([
          "Noted the dryer.",
          "Second done.",
          "Third reply.",
          "",
        ]);
        // The first exchange's rows are as they were; the second's invalid call has none.
        expect(toolRows(last.record).slice(0, 4)).toEqual(rows);
        expect(
          toolRows(last.record).map(
            (row) => partsOf(row).result.output?.status,
          ),
        ).toEqual([
          "recorded",
          undefined,
          "recorded",
          "recorded",
          "refused",
          "recorded",
          "recorded",
        ]);
        return last.record;
      } finally {
        watching.leave();
      }
    },
    { provider: scripted },
  );

  // Postgres holds one result per call: the invalid one an error with no details, every other its input and receipt
  // under its task's identity.
  const commits = await storedCommits(key);
  expect(commits.map(({ isError }) => isError)).toEqual([
    false,
    false,
    false,
    false,
    true,
    false,
    false,
  ]);
  expect(commits[4]?.details).toBeUndefined();
  const recorded = commits.flatMap(({ taskId, details }) =>
    details?.output.status === "recorded"
      ? [{ commitId: details.output.commitId, taskId }]
      : [],
  );
  expect(recorded.length).toBeGreaterThan(0);
  expect(recorded.map(({ commitId }) => commitId)).toEqual(
    recorded.map(({ taskId }) => `tool:${taskId}`),
  );
  const assistants = await assistantEntries(key);
  expect(await revisionOf(key)).toBe(5);
  // As each issuing entry found it: without its own batch.
  expect(await revisionOf(key, assistants[0])).toBe(0);
  expect(await revisionOf(key, assistants[1])).toBe(2);
  expect(await revisionOf(key, assistants[6])).toBe(4);
  for (const before of [assistants[0], assistants[1], assistants[6]]) {
    if (before === undefined) {
      throw new Error("Too few assistant entries.");
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- One read at a time.
    expect(await newestEntryRead(key, before)).toBeLessThan(before);
  }

  // Reopened from Postgres alone, the conversation shows the same rows.
  await withServer(
    async (reopened) => {
      const cold = await observedFrame(reopened, alice);
      expect(cold.record.messages).toEqual(shown.messages);
    },
    { provider: scripted },
  );
});

const refusedClosing = {
  entries: [["claim/create", { text: "Unknown.", entities: ["e99"] }]],
  endTurn: true,
} as const satisfies JsonObject;

test("multi-round tool-terminated answers carry and concatenate visible exchange prose in entry order, excluding errors, earlier exchanges, and preserving genuine non-tool empty answers", async () => {
  const scripted = scriptedProvider();
  scripted.script([
    // Exchange 1: skill + query + non-closing commit with visible prose across two rounds, then textless closing commit.
    scripted.step(
      [
        fauxThinking("private reasoning"),
        fauxText("Loaded the skill and queried the ledger."),
        fauxToolCall("activate_skill", { name: "eliciting" }, { id: "a" }),
        fauxToolCall("ledger_query", {}, { id: "b" }),
      ],
      { tools: true },
    ),
    scripted.step(
      [
        fauxText("Recorded the dryer batch."),
        commit(
          { entries: [["entity/create", { name: "Batch", kind: "resource" }]] },
          "c",
        ),
      ],
      { tools: true },
    ),
    scripted.step([commit(nothing, "d")], { tools: true }),
    // Exchange 2: refused closing commit with prose, then textless closing commit: carries Exchange 2's prose only.
    scripted.step([fauxText("Repair reply."), commit(refusedClosing, "a")], {
      tools: true,
    }),
    scripted.step([commit(nothing, "b")], { tools: true }),
    // Exchange 3: genuine non-tool empty successful answer stays "".
    scripted.step([]),
  ]);
  const conversationId = "ledger-exchange-prose";
  const alice = aliceIn(conversationId);
  const expected = [
    "Loaded the skill and queried the ledger.\n\nRecorded the dryer batch.",
    "Repair reply.",
    "",
  ];
  const shown = await withServer(
    async (server) => {
      let last: PublicConversation | undefined;
      for (const [index, name] of [
        "multi-round",
        "repair",
        "empty",
      ].entries()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each send settles before the next.
        const { status } = await submit(server, {
          ...alice,
          body: send(name),
        });
        expect(status).toBe(200);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each send settles before the next.
        const settled = await settledFrame(server, alice, index + 1);
        expect(answerTexts(settled.record)).toEqual(
          expected.slice(0, index + 1),
        );
        last = settled.record;
      }
      expect(scripted.requests).toHaveLength(6);
      return last;
    },
    { provider: scripted },
  );

  // Reopened without a writer from Postgres alone, each answer shows the exact same prose.
  await withServer(
    async (reopened) => {
      const cold = await observedFrame(reopened, alice);
      expect(answerTexts(cold.record)).toEqual(expected);
      expect(cold.record.messages).toEqual(shown?.messages);
    },
    { provider: scripted },
  );
});

/** A legal send taking ~60 KiB of JSON: five of them push older history past the 256 KiB tail window. */
const largeText = escaped(10_000, 2);

test("a commit evicted from the public window by later sends still folds: the query and the stored Ledger count it", async () => {
  const scripted = scriptedProvider();
  scripted.script([
    scripted.step(
      [fauxText("Noted."), commit({ ...dryer, endTurn: true }, "a")],
      {
        tools: true,
      },
    ),
    scripted.step("Large one."),
    scripted.step("Large two."),
    scripted.step("Large three."),
    scripted.step("Large four."),
    scripted.step("Large five."),
    scripted.step([fauxToolCall("ledger_query", {}, { id: "a" })], {
      tools: true,
    }),
    scripted.step("Checked."),
  ]);
  const conversationId = "ledger-evicted";
  const key = keyOf(conversationId);
  const alice = aliceIn(conversationId);
  await withServer(
    async (server) => {
      const sends = [
        send("first"),
        send("large-1", largeText),
        send("large-2", largeText),
        send("large-3", largeText),
        send("large-4", largeText),
        send("large-5", largeText),
        send("check"),
      ];
      let checked;
      for (const [index, body] of sends.entries()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each send waits for the one before it to settle.
        expect((await submit(server, { ...alice, body })).status).toBe(200);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each send waits for the one before it to settle.
        checked = await settledFrame(server, alice, index + 1);
      }
      expect(checked?.record.window.olderRowsOmitted).toBe(true);
      // The commit's row has left the window; only the query's remains.
      expect(
        toolRows(checked!.record).map((row) => partsOf(row).call.toolName),
      ).toEqual(["ledger_query"]);
      expect(toolResultsOf(scripted.requests[7]).at(-1)?.parsed).toMatchObject({
        revision: 1,
        rejected: [],
      });
    },
    { provider: scripted },
  );
  expect(await revisionOf(key)).toBe(1);
});

test("an abort after a commit is stored leaves its revision: the run ends aborted, the Ledger keeps it", async () => {
  const scripted = scriptedProvider();
  scripted.script([
    scripted.step([commit(dryer, "a")], { tools: true }),
    scripted.step("Never sent.", { held: true }),
  ]);
  const conversationId = "ledger-aborted-after";
  const key = keyOf(conversationId);
  const alice = aliceIn(conversationId);
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const watching = await observe(server, alice);
      try {
        await watching.frameWhen((record) =>
          toolRows(record).some((row) => row.parts.length === 2),
        );
        await waitFor(() => scripted.waiting === 1);
        expect((await abort(server, alice)).status).toBe(200);
        // The held request ignores its cancellation until let go.
        scripted.unblock();
        const stopped = await watching.frameWhen(
          (record) =>
            record.state === "idle" && record.settlements.length === 1,
        );
        expect(stopped.record.settlements[0]).toMatchObject({
          outcome: "aborted",
        });
      } finally {
        watching.leave();
      }
    },
    { provider: scripted },
  );
  expect(await revisionOf(key)).toBe(1);
  expect((await storedCommits(key)).map(({ isError }) => isError)).toEqual([
    false,
  ]);
});

test("a writer killed as a commit's result is stored leaves its intent and no append; the next writer reruns it once, under the same identity", async () => {
  const conversationId = "ledger-crash-before-result";
  const key = keyOf(conversationId);
  await crashAt(conversationId, "pi.tool-result", {
    name: "ledger_commit",
    arguments: dryer,
  });

  // Before any recovery, Postgres holds the issued call and no result: nothing is appended.
  const [issued, ...others] = await storedToolTasks(key);
  expect(others).toEqual([]);
  expect(issued).toMatchObject({ status: "running", phase: "execute" });
  expect(await storedCommits(key)).toEqual([]);
  expect(await revisionOf(key)).toBe(0);

  const scripted = scriptedProvider();
  scripted.script([
    scripted.step("Recovered."),
    scripted.step("Second answered."),
  ]);
  const alice = aliceIn(conversationId);
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("second") })).status,
      ).toBe(200);
      const settled = await settledFrame(server, alice, 2);
      const [row] = toolRows(settled.record).map(partsOf);
      expect(row?.call.toolCallId).toBe(`tool:${issued?.id}`);
      expect(row?.result.output).toMatchObject({
        status: "recorded",
        commitId: `tool:${issued?.id}`,
        ids: ["e1", "r1"],
      });
    },
    { provider: scripted },
  );
  const commits = await storedCommits(key);
  expect(commits).toHaveLength(1);
  expect(commits[0]).toMatchObject({
    taskId: issued?.id,
    isError: false,
    details: {
      output: {
        status: "recorded",
        commitId: `tool:${issued?.id}`,
        revision: 1,
      },
    },
  });
  expect(await revisionOf(key)).toBe(1);
});

test("a stop stored while a crashed conversation's rerun commit is held before it runs leaves no append", async () => {
  const conversationId = "ledger-crash-then-abort";
  const key = keyOf(conversationId);
  await crashAt(conversationId, "pi.tool-result", {
    name: "ledger_commit",
    arguments: dryer,
  });
  expect(await storedCommits(key)).toEqual([]);

  // Both orders are real; this pins the stop first. The rerun commit is held off the writer's line, as its tool is
  // invoked and before it reads anything, so the stop's commit lands first; the other order is the stop after a
  // stored commit, above.
  const execute = ledgerCommit.execute.bind(ledgerCommit);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const held = vi
    .spyOn(ledgerCommit, "execute")
    .mockImplementation(async (...args) => {
      entered.resolve();
      await gate.promise;
      return execute(...args);
    });
  const scripted = scriptedProvider();
  scripted.script([scripted.step("Never sent.", { held: true })]);
  try {
    const alice = aliceIn(conversationId);
    await withServer(
      async (server) => {
        try {
          // A second send opens the writer, which reruns the issued commit; the send waits behind the run.
          expect(
            (await submit(server, { ...alice, body: send("second") })).body,
          ).toMatchObject({ status: "queued" });
          await entered.promise;
          expect((await abort(server, alice)).body).toEqual({
            status: "stop-requested",
          });
          expect(await storedCommits(key)).toEqual([]);
          gate.resolve();
          const stopped = await settledFrame(server, alice, 2);
          // The run ends aborted, and the second send is withdrawn before it was placed.
          expect(stopped.record.settlements).toMatchObject([
            { outcome: "aborted" },
            { outcome: "aborted" },
          ]);
          expect(stopped.record.sendReceipts.second?.status).toBe("withdrawn");
          expect(scripted.requests).toEqual([]);
        } finally {
          gate.resolve();
        }
      },
      { provider: scripted },
    );
  } finally {
    held.mockRestore();
  }
  const commits = await storedCommits(key);
  expect(commits.map(({ isError }) => isError)).toEqual([true]);
  expect(await revisionOf(key)).toBe(0);
});

test("ledger_commit sizes normalized public arguments once while still rejecting oversized normalized args and ill-formed strings", async () => {
  const proposal = (padLength: number): JsonObject => ({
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
      [
        "reflection/create",
        {
          text: "x".repeat(padLength),
          netElements: [{ kind: "place", id: "p-dryer" }],
          entities: ["$0"],
        },
      ],
    ],
  });
  const baseBytes = Buffer.byteLength(JSON.stringify(proposal(0)), "utf8");
  // Stripping legacy `"kind":"place",` (15 bytes): 65,546 -> 65,531 fits; 65,552 -> 65,537 fails.
  const fittingRaw = proposal(65_546 - baseBytes);
  const oversizedNormalized = proposal(65_552 - baseBytes);
  expect(Buffer.byteLength(JSON.stringify(fittingRaw), "utf8")).toBe(65_546);
  expect(Buffer.byteLength(JSON.stringify(oversizedNormalized), "utf8")).toBe(
    65_552,
  );

  const scripted = scriptedProvider();
  scripted.script([
    scripted.step(
      [
        commit(fittingRaw, "c-fit"),
        commit(oversizedNormalized, "c-over"),
        commit(
          {
            entries: [
              ["entity/create", { name: "Bad\u0000Name", kind: "resource" }],
            ],
          },
          "c-nul",
        ),
      ],
      { tools: true },
    ),
    scripted.step("Done."),
  ]);
  const alice = aliceIn("ledger-normalized-size");
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("first") })).status,
      ).toBe(200);
      const done = await settledFrame(server, alice, 1);
      expect(
        (scripted.requests[1] ?? [])
          .filter((message) => message.role === "toolResult")
          .map(({ toolCallId, isError }) => ({ toolCallId, isError })),
      ).toEqual([
        { toolCallId: "c-fit", isError: false },
        { toolCallId: "c-over", isError: true },
        { toolCallId: "c-nul", isError: true },
      ]);

      const commitRows = done.record.messages.filter((message) =>
        message.parts.some(
          (part) =>
            part.type === "toolCall" && part.toolName === "ledger_commit",
        ),
      );
      expect(commitRows).toHaveLength(1);
      const callPart = commitRows[0]?.parts.find(
        (part) => part.type === "toolCall",
      );
      expect(
        callPart?.type === "toolCall"
          ? Buffer.byteLength(JSON.stringify(callPart.input), "utf8")
          : -1,
      ).toBe(65_531);
      expect(
        commitRows[0]?.parts.find((part) => part.type === "toolResult"),
      ).toMatchObject({
        type: "toolResult",
        isError: false,
        output: {
          status: "recorded",
          notes: expect.arrayContaining([droppedKindsNote(1)]) as unknown,
        },
      });
    },
    { provider: scripted },
  );
});

const entityCommit = (name: string) =>
  ({
    entries: [["entity/create", { name, kind: "resource" }]],
    endTurn: true,
  }) as const satisfies JsonObject;

test("ledger_query uses a fixed O(1) snapshot query count independent of placed users/commits and tolerates escaped NUL/surrogates in native records", async () => {
  const gated = gatedPool();
  const scripted = scriptedProvider();
  scripted.script([
    // Turn 1: 1 user + 1 commit + query (small N = 1).
    scripted.step(
      [
        fauxThinking("raw\u0000and\ud800surrogate"),
        fauxText("First."),
        commit(
          {
            entries: [["entity/create", { name: "Item-1", kind: "resource" }]],
          },
          "c-1",
        ),
        fauxToolCall("ledger_query", {}, { id: "q-1" }),
      ],
      { tools: true },
    ),
    scripted.step("Done 1."),
    // Turns 2..6: 5 more placed users + 5 more commits.
    ...Array.from({ length: 5 }, (_, index) =>
      scripted.step(
        [
          fauxText(`Turn ${index + 2}.`),
          commit(entityCommit(`Item-${index + 2}`), `c-${index + 2}`),
        ],
        { tools: true },
      ),
    ),
    // Turn 7: query over 6 placed users + 6 commits (larger N = 6).
    scripted.step([fauxToolCall("ledger_query", {}, { id: "q-2" })], {
      tools: true,
    }),
    scripted.step("Done 7."),
    // Second conversation on the same server: small N = 1 (1 user + 1 commit, then query).
    scripted.step([fauxText("One."), commit(entityCommit("Solo"), "s-1")], {
      tools: true,
    }),
    scripted.step([fauxToolCall("ledger_query", {}, { id: "s-q" })], {
      tools: true,
    }),
    scripted.step("Solo done."),
  ]);

  const alice = aliceIn("ledger-fixed-queries");
  const smallAlice = aliceIn("ledger-fixed-queries-small");
  let smallQueryStatements = 0;
  let largeQueryStatements = 0;
  await withServer(
    async (server) => {
      for (let turn = 1; turn <= 6; turn += 1) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each turn settles before the next.
        const admitted = await submit(server, {
          ...alice,
          body: send(`u-${turn}`),
        });
        expect(admitted.status).toBe(200);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each turn settles before the next.
        await settledFrame(server, alice, turn);
      }
      const largeHold = gated.hold("LEFT JOIN");
      expect(
        (await submit(server, { ...alice, body: send("u-7") })).status,
      ).toBe(200);
      const largeCheckout = await largeHold;
      gated.release();
      await settledFrame(server, alice, 7);
      largeQueryStatements = gated.statementsOf(largeCheckout).length;

      expect(
        (await submit(server, { ...smallAlice, body: send("solo-1") })).status,
      ).toBe(200);
      await settledFrame(server, smallAlice, 1);
      const smallHold = gated.hold("LEFT JOIN");
      expect(
        (await submit(server, { ...smallAlice, body: send("solo-2") })).status,
      ).toBe(200);
      const smallCheckout = await smallHold;
      gated.release();
      await settledFrame(server, smallAlice, 2);
      smallQueryStatements = gated.statementsOf(smallCheckout).length;

      const largeResult = toolResultsOf(scripted.requests[8]).at(-1)?.parsed;
      const smallResult = toolResultsOf(scripted.requests[11]).at(-1)?.parsed;
      expect(toolResultsOf(scripted.requests[1]).at(-1)?.parsed).toMatchObject({
        revision: 1,
        rejected: [],
      });
      expect(largeResult).toMatchObject({
        revision: 6,
        rejected: [],
        map: expect.stringContaining("Item-6") as string,
      });
      expect((largeResult as { map: string }).map).not.toContain("Solo");
      expect(smallResult).toMatchObject({
        revision: 1,
        rejected: [],
        map: expect.stringContaining("Solo") as string,
      });
      expect((smallResult as { map: string }).map).not.toContain("Item-1");
    },
    { provider: scripted, pool: gated.pool },
  );

  // Fixed snapshot roundtrips: BEGIN, storages, entries LEFT JOIN tasks, submissions, COMMIT (5 statements) regardless of N.
  expect(smallQueryStatements).toBe(5);
  expect(largeQueryStatements).toBe(5);
  expect(gated.mostInFlightOnReads()).toBe(1);

  // Cold reopen in a fresh server still isolates both conversations' physical storages.
  const reopenedScript = scriptedProvider();
  reopenedScript.script([
    reopenedScript.step([fauxToolCall("ledger_query", {}, { id: "a-q2" })], {
      tools: true,
    }),
    reopenedScript.step("A cold."),
    reopenedScript.step([fauxToolCall("ledger_query", {}, { id: "s-q2" })], {
      tools: true,
    }),
    reopenedScript.step("S cold."),
  ]);
  await withServer(
    async (reopened) => {
      for (const [conv, key, count] of [
        [alice, "u-8", 8],
        [smallAlice, "solo-3", 3],
      ] as const) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Ordered cold reopen turns.
        const admitted = await submit(reopened, { ...conv, body: send(key) });
        expect(admitted.status).toBe(200);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Wait for cold reopen turn to settle.
        await settledFrame(reopened, conv, count);
      }
      const reopenedLarge = toolResultsOf(reopenedScript.requests[1]).at(
        -1,
      )?.parsed;
      const reopenedSmall = toolResultsOf(reopenedScript.requests[3]).at(
        -1,
      )?.parsed;
      expect(reopenedLarge).toMatchObject({
        revision: 6,
        map: expect.stringContaining("Item-6") as string,
      });
      expect((reopenedLarge as { map: string }).map).not.toContain("Solo");
      expect(reopenedSmall).toMatchObject({
        revision: 1,
        map: expect.stringContaining("Solo") as string,
      });
      expect((reopenedSmall as { map: string }).map).not.toContain("Item-1");
    },
    { provider: reopenedScript },
  );
});

test("held ledger_query PG read does not hold the writer lock, keeps a stable snapshot, and never hangs cancel, close, or takeover", async () => {
  // 1. Concurrent writer commit while ledger_query is held mid-snapshot.
  const gated = gatedPool();
  const scripted = scriptedProvider();
  scripted.script([
    scripted.step([fauxText("Init."), commit(entityCommit("Initial"), "i-1")], {
      tools: true,
    }),
    scripted.step([fauxToolCall("ledger_query", {}, { id: "q-held" })], {
      tools: true,
    }),
    scripted.step("Query done."),
    scripted.step("Queued send done."),
  ]);
  const alice = aliceIn("ledger-held-concurrent");
  await withServer(
    async (server) => {
      expect(
        (await submit(server, { ...alice, body: send("init") })).status,
      ).toBe(200);
      await settledFrame(server, alice, 1);

      const held = gated.hold("LEFT JOIN");
      expect(
        (await submit(server, { ...alice, body: send("trigger-query") }))
          .status,
      ).toBe(200);
      await held;

      // While ledger_query's PG read is held, another operation commits on the same writer without blocking.
      expect(
        await submit(server, { ...alice, body: send("concurrent-send") }),
      ).toMatchObject({ status: 200, body: { status: "queued" } });

      gated.release();
      await settledFrame(server, alice, 3);
      expect(toolResultsOf(scripted.requests[2]).at(-1)?.parsed).toMatchObject({
        revision: 1,
        rejected: [],
        map: expect.stringContaining("Initial") as string,
      });
    },
    { provider: scripted, pool: gated.pool },
  );

  // 2-4. Held ledger_query (after abort / after takeover) and held ledger_commit: server.close() stays pending until
  //      the held client unwinds, rolls back as sole later statement, and releases to an idle pool.
  const assertCloseDrainsHeldRead = async (
    conversationId: string,
    step: Parameters<ReturnType<typeof scriptedProvider>["step"]>[0],
    whileHeld?: (
      server: HashAgentServer,
      target: ReturnType<typeof aliceIn>,
    ) => Promise<void>,
  ) => {
    const heldPool = gatedPool();
    const heldProvider = scriptedProvider();
    heldProvider.script([
      heldProvider.step(step, { tools: true }),
      heldProvider.step("Never reached."),
    ]);
    const target = aliceIn(conversationId);
    const server = await startServer(heldProvider, { pool: heldPool.pool });
    try {
      const held = heldPool.hold("LEFT JOIN");
      expect(
        (await submit(server, { ...target, body: send("trigger") })).status,
      ).toBe(200);
      const checkout = await held;
      await whileHeld?.(server, target);
      const beforeClose = heldPool.statementsOf(checkout).length;
      const closing = server.close();
      const raced = await Promise.race([
        closing.then(() => "closed" as const),
        new Promise<"pending">((resolve) => {
          setTimeout(() => {
            resolve("pending");
          }, 50);
        }),
      ]);
      expect(raced).toBe("pending");
      heldPool.release();
      await closing;
      expect(heldPool.statementsOf(checkout).slice(beforeClose)).toEqual([
        "ROLLBACK",
      ]);
      expect(poolIsIdle()).toBe(true);
    } finally {
      heldPool.release();
      heldProvider.unblock();
      await server.close();
    }
  };

  await assertCloseDrainsHeldRead(
    "ledger-held-cancel",
    [fauxToolCall("ledger_query", {}, { id: "q-cancel" })],
    async (server, target) => {
      expect(await abort(server, target)).toMatchObject({
        status: 200,
        body: { status: "stop-requested" },
      });
      const frame = await settledFrame(server, target, 1);
      expect(frame.record.settlements[0]).toMatchObject({ outcome: "aborted" });
    },
  );
  await assertCloseDrainsHeldRead(
    "ledger-held-takeover-close",
    [fauxToolCall("ledger_query", {}, { id: "q-close" })],
    () => claimElsewhere(keyOf("ledger-held-takeover-close")),
  );
  await assertCloseDrainsHeldRead("ledger-held-commit-close", [
    fauxText("Committing."),
    commit(entityCommit("HeldCommit"), "hc-1"),
  ]);

  // 5. Held ledger_commit on takeover: authenticated GET /observe triggers retirement (503 Retry-After: 1), a second
  //    GET /observe succeeds writerless, and releasing before server.close() rolls back without storing a commit.
  const retirePool = gatedPool();
  const retireProvider = scriptedProvider();
  retireProvider.script([
    retireProvider.step(
      [fauxText("Committing."), commit(entityCommit("FencedCommit"), "fc-1")],
      { tools: true },
    ),
    retireProvider.step("Never reached."),
  ]);
  const retireTarget = aliceIn("ledger-held-commit-retire");
  const retireServer = await startServer(retireProvider, {
    pool: retirePool.pool,
  });
  try {
    const held = retirePool.hold("LEFT JOIN");
    expect(
      (await submit(retireServer, { ...retireTarget, body: send("trigger") }))
        .status,
    ).toBe(200);
    const checkout = await held;
    await claimElsewhere(keyOf(retireTarget.conversationId));
    const fenced = await observe(retireServer, retireTarget);
    expect(fenced.status).toBe(503);
    expect(fenced.headers["retry-after"]).toBe("1");
    fenced.leave();
    const writerless = await observe(retireServer, retireTarget);
    expect(writerless.status).toBe(200);
    writerless.leave();
    const beforeRelease = retirePool.statementsOf(checkout).length;
    retirePool.release();
    await waitFor(poolIsIdle);
    expect(retirePool.statementsOf(checkout).slice(beforeRelease)).toEqual([
      "ROLLBACK",
    ]);
    expect(await storedCommits(keyOf(retireTarget.conversationId))).toEqual([]);
    await retireServer.close();
    expect(poolIsIdle()).toBe(true);
  } finally {
    retirePool.release();
    retireProvider.unblock();
    await retireServer.close();
  }
  expect(serveErrors).toEqual([]);
});

test("comment turns resolve Ledger comments without counting as spoken interview exchanges", async () => {
  const comment = {
    id: "n1",
    records: ["e1"],
    quote: "Intake",
    text: "Rename to Triage",
  } as const;
  const alice = aliceIn("ledger-comment-turn");
  const scripted = scriptedProvider();
  const update = {
    name: "Triage",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
    resolves: ["n1"],
  };
  scripted.script([
    scripted.step(
      [fauxText("Recorded intake."), commit(entityCommit("Intake"), "c-1")],
      { tools: true },
    ),
    scripted.step(
      [
        fauxText("Updated to Triage."),
        commit(
          { entries: [["entity/update/e1", update]], endTurn: true },
          "c-2",
        ),
      ],
      { tools: true },
    ),
  ]);

  await withServer(
    async (server) => {
      const firstSubmit = await submit(server, {
        ...alice,
        body: send("k-1", "We start at intake."),
      });
      expect(firstSubmit.status).toBe(200);
      await settledFrame(server, alice, 1);
      const commentSubmit = await submit(server, {
        ...alice,
        body: {
          clientDeliveryKey: "k-comment",
          input: { comments: [comment] },
        },
      });
      expect(commentSubmit.status).toBe(200);
      const frame = await settledFrame(server, alice, 2);

      const commits = await storedCommits(keyOf(alice.conversationId));
      expect(commits.map((entry) => entry.details?.output)).toEqual([
        expect.objectContaining({ status: "recorded", exchanges: 1 }),
        expect.objectContaining({ status: "recorded", exchanges: 1 }),
      ]);
      const folded = await readStored(keyOf(alice.conversationId), readLedger);
      expect(folded.state.comments[0]?.resolvedBy).toBeDefined();
      expect(
        frame.record.messages.some(
          (message) =>
            message.role === "user" &&
            message.parts[0]?.type === "ledgerComments" &&
            message.parts[0].comments[0]?.id === "n1",
        ),
      ).toBe(true);
    },
    { provider: scripted },
  );
});
