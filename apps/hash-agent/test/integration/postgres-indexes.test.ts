/**
 * The plans PostgreSQL chooses for the reads the schema's indexes are for (`postgres-migrations.ts`), over many
 * storages' analysed rows, with every scan type allowed. The reads that exist are explained as the code sends them; the
 * others as the rows they want.
 */
import { type EntryId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { beforeAll, expect, test } from "vitest";

import { readPostgresSnapshot } from "../../src/storage/postgres/postgres-conversation-reads.ts";
import { hashTextKey } from "../../src/storage/postgres/postgres-migrations.ts";
import { unfinishedStorageKeys } from "../../src/storage/postgres/postgres-unfinished-storages.ts";
import { interceptPool, useTestDatabase } from "./postgres-test-database.ts";

import type { ConversationSnapshot } from "../../src/shared/conversation-reads.ts";
import type { Client } from "pg";

const schema = "hash_agent";
const root = ROOT_CONVERSATION_ID;
const { ownerClient, newRuntimePool } = useTestDatabase({
  migrate: true,
  owner: true,
});

/** The storage read: one of many, its conversation longer than the others. */
const longStorage = 150;
const storages = 300;
const rounds = 60;
const longRounds = 2_000;
/** A storage of one spoken send with a version load, then `trailingComments` sends of comments. */
const commentedStorage = 301;
const trailingComments = 3_000;

/**
 * Each storage holds one conversation of tool rounds, ten IDs a round: a send opens every tenth round, every fourth of
 * them comments and one in fifty with a version load; then an assistant entry, two tool tasks and their results, one in
 * ten of them a Ledger commit. One storage in a hundred stopped in its last round, its tasks unfinished.
 */
beforeAll(async () => {
  const owner = ownerClient();
  const filler = "repeat('x', 600)";
  const everyRound = `FROM generate_series(1, ${storages}) AS s
    CROSS JOIN LATERAL generate_series(1, CASE WHEN s = ${longStorage} THEN ${longRounds} ELSE ${rounds} END) AS r`;
  await owner.query(
    `INSERT INTO "${schema}".storages (storage_key, owner_token, next_id, next_seq, conversation_id, actor_key, web_id)
      SELECT 'key-' || s, 'token', 1000000, 2, 'conversation-' || s, 'actor-' || s % 100, 'web-' || s % 150
      FROM generate_series(1, ${commentedStorage}) AS s ORDER BY s`,
  );
  await owner.query(
    `INSERT INTO "${schema}".entries (storage_id, id, conversation_id, commit_seq, kind, is_send, is_comment,
        has_version_load, record)
      SELECT ${commentedStorage}, id, 1, 1, 'hash-agent.user', true, id > 1, id = 1,
        json_build_object('id', id, 'text', ${filler})::text
      FROM generate_series(1, ${trailingComments + 1}) AS id`,
  );
  await owner.query(
    `INSERT INTO "${schema}".entries (storage_id, id, conversation_id, commit_seq, kind, by_task_id, is_send, is_comment,
        has_version_load, is_ledger_commit, record)
      SELECT s, r * 10 + entry.at, 1, 1, entry.kind,
        CASE WHEN entry.kind = 'pi.tool-result' THEN r * 10 + entry.at - 2 END, entry.at = 0,
        entry.at = 0 AND r % 40 = 0, entry.at = 0 AND r % 500 = 0, entry.at = 4 AND r % 5 = 0,
        json_build_object('id', r * 10 + entry.at, 'byTaskId', r * 10 + entry.at - 2, 'text', ${filler})::text
      ${everyRound}
      CROSS JOIN (VALUES (0, 'hash-agent.user'), (1, 'pi.assistant'), (4, 'pi.tool-result'), (5, 'pi.tool-result'))
        AS entry (at, kind)
      WHERE entry.at > 0 OR r % 10 = 0`,
  );
  await owner.query(
    `INSERT INTO "${schema}".tasks (storage_id, id, conversation_id, kind, status, abort_requested, background,
        assistant_id, record)
      SELECT s, r * 10 + task.at, 1, 'pi.tool',
        CASE WHEN s % 100 = 50 AND r = CASE WHEN s = ${longStorage} THEN ${longRounds} ELSE ${rounds} END
          THEN 'running' ELSE 'terminal' END,
        false, false, r * 10 + 1, json_build_object('id', r * 10 + task.at, 'text', ${filler})::text
      ${everyRound} CROSS JOIN (VALUES (2), (3)) AS task (at)`,
  );
  await owner.query(
    `INSERT INTO "${schema}".submissions (storage_id, id, conversation_id, request_id, type, status, answer_id, record)
      SELECT s, r * 10 + 9, 1, 'request-' || r, 'input', 'done', r * 10 + 91,
        json_build_object('id', r * 10 + 9, 'text', ${filler})::text
      ${everyRound} WHERE r % 10 = 0`,
  );
  await owner.query("ANALYZE");
});

type PlanNode = {
  "Node Type": string;
  "Index Name"?: string;
  "Actual Rows"?: number;
  "Rows Removed by Filter"?: number;
  Plans?: PlanNode[];
};

const nodesOf = (node: PlanNode): PlanNode[] => [
  node,
  ...(node.Plans ?? []).flatMap(nodesOf),
];

/** The scans of the plan chosen for `sql`; `analyze` runs it, for the rows each read. */
const scanNodesOf = async (
  sql: string,
  params: readonly unknown[],
  { analyze = false }: { readonly analyze?: boolean } = {},
) => {
  const { rows } = await ownerClient().query<{
    "QUERY PLAN": [{ Plan: PlanNode }];
  }>(`EXPLAIN (FORMAT JSON${analyze ? ", ANALYZE" : ""}) ${sql}`, [...params]);
  return nodesOf(rows[0]!["QUERY PLAN"][0].Plan).filter((node) =>
    node["Node Type"].includes("Scan"),
  );
};

/** How the plan chosen for `sql` reads its tables: each index it scans, or the type of a scan without one. */
const scansOf = async (sql: string, params: readonly unknown[]) =>
  (await scanNodesOf(sql, params))
    .map((node) => node["Index Name"] ?? node["Node Type"])
    .toSorted();

/** The one statement `read` sends after its snapshot's first. */
const statementOf = async (
  read: (snapshot: ConversationSnapshot) => Promise<unknown>,
  storage = longStorage,
) => {
  const { pool, setAround } = interceptPool(newRuntimePool());
  const sent: { sql: string; params: readonly unknown[] }[] = [];
  setAround((sql, run, _client, params) => {
    if (/^\s*(?:SELECT|WITH)\b/u.test(sql)) {
      sent.push({ sql, params });
    }
    return run();
  });
  await readPostgresSnapshot(
    { pool, schema, key: `key-${storage}` },
    async (snapshot) => {
      expect(await read(snapshot)).not.toHaveLength(0);
    },
  );
  expect(sent).toHaveLength(2);
  return sent[1]!;
};

const scansOfRead = async (
  read: (snapshot: ConversationSnapshot) => Promise<unknown>,
) => {
  const { sql, params } = await statementOf(read);
  return scansOf(sql, params);
};

const entries = `"${schema}".entries WHERE storage_id = $1 AND conversation_id = $2`;
const conversation = [longStorage, root];

test("the storages of a conversation ID, and of an actor in a web, are found by index", async () => {
  expect(
    await scansOf(
      `SELECT storage_key FROM "${schema}".storages
        WHERE ${hashTextKey("conversation_id")} = ${hashTextKey("$1::text")} AND conversation_id = $1`,
      ["conversation-7"],
    ),
  ).toEqual(["storages_by_conversation_hash"]);
  expect(
    await scansOf(
      `SELECT storage_key FROM "${schema}".storages
        WHERE ${hashTextKey("actor_key")} = ${hashTextKey("$1::text")} AND actor_key = $1
          AND ${hashTextKey("web_id")} = ${hashTextKey("$2::text")} AND web_id = $2`,
      ["actor-7", "web-7"],
    ),
  ).toEqual(["storages_by_actor_web_hash"]);
});

test("the Ledger's sends and commits are read by the indexes of their flags, and an exchange's assistant entries from the send found before them", async () => {
  expect(await scansOfRead((snapshot) => snapshot.ledgerEntries(root))).toEqual(
    ["entries_ledger_commits", "entries_sends", "tasks_pkey"],
  );
  expect(
    await scansOfRead(async (snapshot) => [
      ...(await snapshot.exchangeAssistants(root, [10_091 as EntryId])).keys(),
    ]),
  ).toEqual(["entries_pkey", "entries_sends"]);
});

test("a conversation's sends and version loads are read by the index of their flag", async () => {
  for (const { sends, index, newest, before9000 } of [
    { sends: "any", index: "entries_sends", newest: 20_000, before9000: 8_900 },
    {
      sends: "spoken",
      index: "entries_sends",
      newest: 19_900,
      before9000: 8_900,
    },
    {
      sends: "withVersionLoad",
      index: "entries_version_loads",
      newest: 20_000,
      before9000: 5_000,
    },
  ] as const) {
    for (const { before, id } of [
      { before: undefined, id: newest },
      { before: 9_000 as EntryId, id: before9000 },
    ]) {
      expect(
        // oxlint-disable-next-line eslint/no-await-in-loop -- One client explains one query at a time.
        await scansOfRead(async (snapshot) => {
          const latest = await snapshot.latestSend(root, sends, before);
          expect(latest?.id, `${sends} before ${before}`).toBe(id);
          return [latest];
        }),
        `${sends} before ${before}`,
      ).toEqual([index]);
    }
  }

  expect(
    await scansOf(
      `SELECT record FROM ${entries} AND is_send AND id >= $3 AND id <= $4 ORDER BY id`,
      [...conversation, 5_000, 6_000],
    ),
  ).toEqual(["entries_sends"]);
  expect(
    (
      await scansOf(`SELECT min(id) FROM ${entries} AND is_send AND id > $3`, [
        ...conversation,
        5_000,
      ])
    ).filter((scan) => scan !== "Subquery Scan"),
  ).toEqual(["entries_sends"]);
});

test("behind thousands of comments, the newest send and the newest version load are each read as one row", async () => {
  for (const { sends, id } of [
    { sends: "any", id: trailingComments + 1 },
    { sends: "withVersionLoad", id: 1 },
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- One client explains one query at a time.
    const { sql, params } = await statementOf(async (snapshot) => {
      const latest = await snapshot.latestSend(root, sends);
      expect(latest?.id, sends).toBe(id);
      return [latest];
    }, commentedStorage);
    // oxlint-disable-next-line eslint/no-await-in-loop -- One client explains one query at a time.
    const scans = await scanNodesOf(sql, params, { analyze: true });
    expect(
      scans.map((node) => [
        node["Actual Rows"],
        node["Rows Removed by Filter"] ?? 0,
      ]),
      sends,
    ).toEqual([[1, 0]]);
  }
});

test("unfinished tasks, of one conversation and of every storage, are read by the index of unfinished tasks", async () => {
  expect(await scansOfRead((snapshot) => snapshot.liveTasks(root))).toEqual([
    "tasks_unfinished",
  ]);
  expect(
    await scansOf(
      `SELECT DISTINCT storage_id FROM "${schema}".tasks WHERE status <> 'terminal'`,
      [],
    ),
  ).toEqual(["tasks_unfinished"]);

  const sent: string[] = [];
  const { rows } = await ownerClient().query<{ storage_key: string }>(
    `SELECT storage_key FROM "${schema}".storages WHERE storage_id % 100 = 50 ORDER BY storage_id`,
  );
  expect(
    await unfinishedStorageKeys(
      {
        query: ((sql: string, params: unknown[]) => {
          sent.push(sql);
          return ownerClient().query(sql, params);
        }) as Client["query"],
      },
      schema,
    ),
  ).toEqual(rows.map(({ storage_key: storageKey }) => storageKey));
  expect(sent).toHaveLength(1);
  expect(await scansOf(sent[0]!, [])).toContain("tasks_unfinished");
});

test("the done submissions that share an answer are read by the index of answers", async () => {
  expect(
    await scansOfRead((snapshot) =>
      snapshot.doneSubmissionsAnswering(root, [5_091, 6_091] as EntryId[]),
    ),
  ).toEqual(["submissions_by_answer"]);
});

test("tool results are read by the index of their assistant entries, and over a long range by that of their tasks too", async () => {
  const results = (
    range: Pick<
      Parameters<ConversationSnapshot["completedToolResults"]>[0],
      "maxAssistantId" | "minEntryId" | "stopAtNextUser"
    >,
  ) =>
    scansOfRead(
      async (snapshot) =>
        (
          await snapshot.completedToolResults(
            { conversationId: root, ...range },
            32,
            undefined,
          )
        ).items,
    );
  // The newest hundred rounds, and a hundred older ones up to the send after them.
  expect(await results({ minEntryId: 19_001 as EntryId })).toEqual([
    "entries_pkey",
    "tasks_by_assistant",
  ]);
  expect(
    await results({
      minEntryId: 9_001 as EntryId,
      maxAssistantId: 9_991 as EntryId,
      stopAtNextUser: { kind: "hash-agent.user", after: 9_991 as EntryId },
    }),
  ).toEqual(["entries_pkey", "entries_pkey", "tasks_by_assistant"]);
  // The whole conversation: read in order, so a page ends the scan.
  expect(await results({ minEntryId: 1 as EntryId })).toEqual([
    "entries_by_task",
    "tasks_by_assistant",
  ]);
});
