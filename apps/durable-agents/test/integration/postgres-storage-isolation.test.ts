/**
 * Two storages sharing one set of Postgres tables, with the same IDs, never see each other's rows.
 *
 * Storage B is filled first with a workload that covers every table: conversations (owned and forked), entries with
 * head markers, tasks, submissions, documents of every scope with revisions, retirements and fork copies. Storage A
 * then runs the same workload, so every ID collides, with different contents (and B holds more rows besides). Every read
 * path on A is compared with the same reads on a reference storage that ran A's workload alone in a schema of its own:
 * a statement missing its `storage_id` predicate returns or counts B's rows, and the two differ. B's rows are compared
 * byte for byte before and after everything A does, takeover included.
 */
/* oxlint-disable eslint/no-await-in-loop -- Commits run in order, a scan follows its cursor, and reads run one at a time so both storages are read alike. */
import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type Cursor,
  type DocumentAddress,
  type DocumentCreate,
  type DocumentId,
  type DocumentPoint,
  type EntryId,
  type Id,
  type Page,
  ROOT_CONVERSATION_ID,
  type Seq,
  type StorageWrite,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import {
  openPostgresStorage,
  type PostgresStorage,
} from "../../src/storage/postgres/postgres-storage";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });

const newSchema = () => `pi_durable_test_${randomUUID().replaceAll("-", "")}`;
const shared = newSchema();
const reference = newSchema();

afterAll(async () => {
  await admin.query(
    `DROP SCHEMA IF EXISTS "${shared}", "${reference}" CASCADE`,
  );
  await admin.end();
});

const id = <I extends Id<string>>(value: number) => value as I;
const conversationId = (value: number) => id<ConversationId>(value);
const entryId = (value: number) => id<EntryId>(value);
const taskId = (value: number) => id<TaskId>(value);
const submissionId = (value: number) => id<SubmissionId>(value);
const documentId = (value: number) => id<DocumentId>(value);

const root = ROOT_CONVERSATION_ID;
const owned = conversationId(30);
const fork = conversationId(31);
const bOnly = conversationId(60);

/** Every ID either storage writes, read on A whether or not A wrote it. */
const ids = {
  conversations: [root, owned, fork, bOnly, conversationId(999)],
  entries: [10, 11, 12, 13, 14, 32, 33, 61, 62, 999].map(entryId),
  tasks: [20, 21, 22, 63, 999].map(taskId),
  submissions: [40, 41, 42, 64, 999].map(submissionId),
  documents: [50, 51, 52, 53, 54, 55, 56, 65, 999].map(documentId),
};

const taskRecord = (
  value: number,
  owner: ConversationId,
  label: string,
  fields: {
    readonly status: "pending" | "running" | "waiting" | "sleeping";
    readonly background: boolean;
    readonly abortRequested: boolean;
  },
): StorageWrite => ({
  type: "task",
  value: {
    id: taskId(value),
    conversationId: owner,
    kind: `job.${label}`,
    version: 1,
    input: { label },
    state: { status: fields.status, checkpoint: { label } },
    background: fields.background,
    abortRequested: fields.abortRequested,
  } as Extract<StorageWrite, { type: "task" }>["value"],
});

const entryRecord = (
  value: number,
  owner: ConversationId,
  label: string,
  head?: number,
): StorageWrite => ({
  type: "entry",
  value: {
    id: entryId(value),
    conversationId: owner,
    kind: `message.${label}`,
    data: { label, value },
    ...(head === undefined ? {} : { head: entryId(head) }),
  },
});

const submissionRecord = (
  value: number,
  owner: ConversationId,
  label: string,
  placedAt?: number,
): StorageWrite => ({
  type: "submission",
  value: (placedAt === undefined
    ? {
        id: submissionId(value),
        conversationId: owner,
        requestId: `request-${value}-${label}`,
        type: "input",
        status: "queued",
      }
    : {
        id: submissionId(value),
        conversationId: owner,
        requestId: `request-${value}-${label}`,
        type: "input",
        status: "placed",
        entry: entryId(placedAt),
      }) as Extract<StorageWrite, { type: "submission" }>["value"],
});

const rewindable = (value: number, owner: ConversationId): DocumentCreate => ({
  id: documentId(value),
  kind: "notes",
  scope: { kind: "conversation", conversationId: owner },
  history: "rewindable",
  fork: "asOf",
});

const latest = (value: number, owner: ConversationId): DocumentCreate => ({
  id: documentId(value),
  kind: "status",
  key: "family-member",
  scope: { kind: "conversation", conversationId: owner },
  history: "latest",
  fork: "current",
});

/**
 * One storage's workload: the same IDs for every label, different contents. `extra` adds rows only B holds, so a scan
 * that reads B's rows returns more items. Returns each commit's seq.
 */
const runWorkload = async (
  storage: PostgresStorage,
  label: string,
  extra: boolean,
): Promise<Seq[]> => {
  const seqs: Seq[] = [];
  const write = async (writes: readonly StorageWrite[]) => {
    seqs.push(await commitWrites(storage, writes, context));
  };
  // B's fork point differs, so a fork walk that read B's conversation would cap A's history elsewhere.
  const forkPoint = label === "b" ? 11 : 12;
  await write([{ type: "conversation", value: { id: root } }]);
  await write([
    entryRecord(10, root, label),
    entryRecord(11, root, label),
    entryRecord(12, root, label, 10),
    taskRecord(20, root, label, {
      status: "pending",
      background: false,
      abortRequested: false,
    }),
    taskRecord(21, root, label, {
      status: "running",
      background: true,
      abortRequested: true,
    }),
    submissionRecord(40, root, label),
    submissionRecord(41, root, label, 11),
  ]);
  await write([
    {
      type: "conversation",
      value: { id: owned, owner: { conversationId: root, taskId: taskId(20) } },
    },
    taskRecord(22, owned, label, {
      status: "sleeping",
      background: false,
      abortRequested: false,
    }),
    entryRecord(13, root, label, 12),
    entryRecord(14, owned, label),
    submissionRecord(42, owned, label),
  ]);
  await write([
    {
      type: "document.create",
      record: {
        id: documentId(50),
        kind: "settings",
        scope: { kind: "session" },
      },
      content: { kind: "base", version: 1, value: { label } },
    },
    {
      type: "document.create",
      record: rewindable(51, root),
      content: { kind: "base", version: 1, value: { label, items: [] } },
    },
    {
      type: "document.create",
      record: latest(52, root),
      content: { kind: "base", version: 1, value: { label, count: 0 } },
    },
    {
      type: "document.create",
      record: {
        id: documentId(53),
        kind: "scratch",
        scope: { kind: "task", taskId: taskId(20) },
      },
      content: { kind: "base", version: 1, value: { label } },
    },
  ]);
  await write([
    {
      type: "document.change",
      id: documentId(51),
      content: {
        kind: "delta",
        version: 1,
        ops: [["p", ["items"], 0, 0, [`${label}-1`]]],
      },
    },
    {
      type: "document.change",
      id: documentId(52),
      content: {
        kind: "delta",
        version: 1,
        ops: [["s", ["count"], 1]],
      },
    },
  ]);
  await write([
    {
      type: "document.change",
      id: documentId(51),
      content: {
        kind: "base",
        version: 2,
        value: { label, items: [`${label}-checkpoint`] },
      },
    },
    {
      type: "document.change",
      id: documentId(52),
      content: { kind: "base", version: 1, value: { label, count: 2 } },
    },
  ]);
  await write([
    { type: "document.retire", id: documentId(52) },
    {
      type: "document.create",
      record: latest(54, root),
      content: { kind: "base", version: 1, value: { label, count: 3 } },
    },
    taskRecord(21, root, label, {
      status: "waiting",
      background: true,
      abortRequested: true,
    }),
    submissionRecord(40, root, label, 12),
  ]);
  await write([
    {
      type: "conversation",
      value: {
        id: fork,
        parent: { conversationId: root, at: entryId(forkPoint) },
      },
    },
    entryRecord(32, fork, label),
    entryRecord(33, fork, label, 32),
    {
      type: "document.copy",
      record: rewindable(55, fork),
      source: { id: documentId(51), at: seqs[4]! },
    },
    {
      type: "document.copy",
      record: latest(56, fork),
      source: { id: documentId(54), at: "current" },
    },
  ]);
  await write([
    {
      type: "document.change",
      id: documentId(55),
      content: {
        kind: "delta",
        version: 1,
        ops: [["p", ["items"], 1, 0, [`${label}-fork`]]],
      },
    },
  ]);
  if (extra) {
    await write([
      { type: "conversation", value: { id: bOnly } },
      entryRecord(61, bOnly, label),
      entryRecord(62, root, label, 61),
      taskRecord(63, root, label, {
        status: "pending",
        background: true,
        abortRequested: false,
      }),
      submissionRecord(64, root, label),
      {
        type: "document.create",
        record: {
          id: documentId(65),
          kind: "settings",
          key: "b-only",
          scope: { kind: "session" },
        },
        content: { kind: "base", version: 1, value: { label } },
      },
    ]);
  }
  return seqs;
};

/** A read's value, or its error message: an unknown conversation is the caller's error on both storages alike. */
const settle = async <T>(read: () => Promise<T>) => {
  try {
    return { value: await read() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

/** Every page of a scan, one or two items at a time, so cursors cross rows on both sides of each other. */
const pages = async <T>(
  scan: (limit: number, cursor: Cursor | undefined) => Promise<Page<T, Cursor>>,
  limit: number,
) => {
  const all: Page<T, Cursor>[] = [];
  let cursor: Cursor | undefined;
  do {
    const next = await scan(limit, cursor);
    all.push(next);
    cursor = next.next;
  } while (cursor !== undefined && all.length < 50);
  return all;
};

/** Every read path of `Storage`, over every ID and filter the workloads use. */
const readEverything = async (
  storage: PostgresStorage,
  seqs: readonly Seq[],
) => {
  const points: DocumentPoint[] = ["current", ...seqs];
  const orders = [undefined, "ascending", "descending"] as const;
  const reads: Record<string, unknown> = {};
  const record = async (name: string, read: () => Promise<unknown>) => {
    reads[name] = await settle(read);
  };
  for (const conversation of ids.conversations) {
    await record(`conversation ${conversation}`, () =>
      storage.conversation(conversation, context),
    );
    await record(`head ${conversation}`, () =>
      storage.findLatestHeadMarker(conversation, undefined, context),
    );
    for (const upper of [11, 12, 33]) {
      await record(`head ${conversation} at ${upper}`, () =>
        storage.findLatestHeadMarker(conversation, entryId(upper), context),
      );
    }
    for (const order of orders) {
      for (const limit of [1, 2, 100]) {
        await record(`entries ${conversation} ${order} ${limit}`, () =>
          pages(
            (pageLimit, cursor) =>
              storage.scanEntries(
                { conversationId: conversation, order },
                pageLimit,
                cursor,
                context,
              ),
            limit,
          ),
        );
      }
      await record(`entries ${conversation} ${order} bounded`, () =>
        storage.scanEntries(
          {
            conversationId: conversation,
            order,
            minEntryId: entryId(11),
            maxEntryId: entryId(32),
          },
          100,
          undefined,
          context,
        ),
      );
    }
    for (const entry of ids.entries) {
      await record(`entry ${entry} in ${conversation}`, () =>
        storage.entry(conversation, entry, context),
      );
    }
    for (const request of [40, 41, 42, 64]) {
      for (const label of ["a", "b"]) {
        const requestId = `request-${request}-${label}`;
        await record(`request ${requestId} in ${conversation}`, () =>
          storage.submissionByRequest(conversation, requestId, context),
        );
      }
    }
  }
  for (const order of orders) {
    for (const query of [
      {},
      { ownerConversationId: root },
      { ownerTaskId: taskId(20) },
    ]) {
      await record(`conversations ${JSON.stringify(query)} ${order}`, () =>
        pages(
          (limit, cursor) =>
            storage.scanConversations(
              { ...query, order },
              limit,
              cursor,
              context,
            ),
          1,
        ),
      );
    }
    for (const query of [
      {},
      { conversationId: root },
      { conversationId: owned },
      { kind: "job.a" },
      { kind: "job.b" },
      { status: "pending" as const },
      { status: "waiting" as const },
      { status: "sleeping" as const },
      { abortRequested: true },
      { background: true },
      { background: false },
    ]) {
      await record(`tasks ${JSON.stringify(query)} ${order}`, () =>
        pages(
          (limit, cursor) =>
            storage.scanTasks({ ...query, order }, limit, cursor, context),
          1,
        ),
      );
    }
    for (const query of [
      {},
      { conversationId: root },
      { status: "queued" as const },
      { status: "placed" as const },
    ]) {
      await record(`submissions ${JSON.stringify(query)} ${order}`, () =>
        pages(
          (limit, cursor) =>
            storage.scanSubmissions(
              { ...query, order },
              limit,
              cursor,
              context,
            ),
          1,
        ),
      );
    }
  }
  for (const entry of ids.entries) {
    await record(`entry ${entry}`, () => storage.entry(entry, context));
  }
  for (const task of ids.tasks) {
    await record(`task ${task}`, () => storage.task(task, context));
  }
  for (const submission of ids.submissions) {
    await record(`submission ${submission}`, () =>
      storage.submission(submission, context),
    );
  }
  const scopes = [
    { kind: "session" as const },
    { kind: "conversation" as const, conversationId: root },
    { kind: "conversation" as const, conversationId: fork },
    { kind: "task" as const, taskId: taskId(20) },
  ];
  const addresses: DocumentAddress[] = [
    { kind: "settings", scope: { kind: "session" } },
    { kind: "settings", key: "b-only", scope: { kind: "session" } },
    { kind: "notes", scope: scopes[1]! },
    { kind: "notes", scope: scopes[2]! },
    { kind: "status", key: "family-member", scope: scopes[1]! },
    { kind: "status", key: "family-member", scope: scopes[2]! },
    { kind: "scratch", scope: scopes[3]! },
  ];
  for (const at of points) {
    for (const document of ids.documents) {
      await record(`document ${document} at ${at}`, () =>
        storage.document(document, at, context),
      );
    }
    for (const address of addresses) {
      await record(`find ${JSON.stringify(address)} at ${at}`, () =>
        storage.findDocument(address, at, context),
      );
    }
    for (const scope of scopes) {
      for (const kind of [undefined, "settings", "notes", "status"]) {
        await record(
          `documents ${JSON.stringify(scope)} ${kind} at ${at}`,
          () =>
            pages(
              (limit, cursor) =>
                storage.scanDocuments(
                  { scope, at, kind },
                  limit,
                  cursor,
                  context,
                ),
              1,
            ),
        );
      }
    }
  }
  return reads;
};

const tables = [
  "durable_metadata",
  "record_ids",
  "conversations",
  "entries",
  "tasks",
  "submissions",
  "documents",
  "document_revisions",
];

/** A storage's rows in every table, as text: its `durable_storages` row and each partitioned table's rows. */
const snapshot = async (schema: string, key: string) => {
  const rows: Record<string, string[]> = {};
  const storage = await admin.query<{ row: string; storage_id: string }>(
    `SELECT row_to_json(s)::text AS row, storage_id FROM "${schema}".durable_storages s WHERE storage_key = $1`,
    [key],
  );
  rows.durable_storages = storage.rows.map((row) => row.row);
  const storageId = storage.rows[0]?.storage_id;
  for (const table of tables) {
    rows[table] = (
      await admin.query<{ row: string }>(
        `SELECT row_to_json(t)::text AS row FROM "${schema}".${table} t WHERE storage_id = $1 ORDER BY 1`,
        [storageId],
      )
    ).rows.map((row) => row.row);
  }
  return rows;
};

describe("Postgres storages sharing one set of tables", () => {
  it("never see each other's rows, on any read or write path", async () => {
    const keyA = `a-${randomUUID()}`;
    const keyB = `b-${randomUUID()}`;
    const storageB = await openPostgresStorage({
      pool: poolConfig,
      schema: shared,
      key: keyB,
    });
    const opened: PostgresStorage[] = [storageB];
    try {
      const seqsB = await runWorkload(storageB, "b", true);
      const beforeB = await snapshot(shared, keyB);
      expect(beforeB.entries).toHaveLength(9);
      expect(beforeB.document_revisions?.length).toBeGreaterThan(0);

      const expected = await openPostgresStorage({
        pool: poolConfig,
        schema: reference,
        key: keyA,
      });
      opened.push(expected);
      const storageA = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
      });
      opened.push(storageA);

      // Empty A reads nothing of B's, at B's own seqs too.
      expect(await readEverything(storageA, seqsB)).toEqual(
        await readEverything(expected, seqsB),
      );

      // The same IDs commit on A: ID claims, document addresses, delta bases and fork copies are A's own.
      const seqsA = await runWorkload(storageA, "a", false);
      const seqsExpected = await runWorkload(expected, "a", false);
      expect(seqsA).toEqual(seqsExpected);
      expect(await storageA.mintId()).toBe(await expected.mintId());

      const readsA = await readEverything(storageA, [...seqsA, ...seqsB]);
      expect(readsA).toEqual(
        await readEverything(expected, [...seqsA, ...seqsB]),
      );
      expect(JSON.stringify(readsA)).not.toContain('"b"');
      expect(JSON.stringify(readsA)).toContain('"a"');

      // A's rows are the reference storage's rows, but for the `storage_id` each schema gave it.
      const partitionRows = async (schema: string) => {
        const { durable_storages: _storage, ...rows } = await snapshot(
          schema,
          keyA,
        );
        return Object.fromEntries(
          Object.entries(rows).map(([table, tableRows]) => [
            table,
            tableRows.map((row) => row.replace(/^\{"storage_id":\d+,/u, "{")),
          ]),
        );
      };
      expect(await partitionRows(shared)).toEqual(
        await partitionRows(reference),
      );

      // Taking A over fences A's earlier opener and leaves B's owner alone.
      const takeover = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
      });
      opened.push(takeover);
      expect(await storageA.isOwner()).toBe(false);
      expect(await takeover.isOwner()).toBe(true);
      expect(await storageB.isOwner()).toBe(true);
      await expect(
        commitWrites(storageA, [entryRecord(90, root, "a")], context),
      ).rejects.toThrow("is owned by a storage opened later");
      await commitWrites(takeover, [entryRecord(90, root, "a")], context);
      const readOnly = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
        readOnly: true,
      });
      opened.push(readOnly);
      expect(await takeover.isOwner()).toBe(true);
      expect((await readOnly.entry(entryId(90), context))?.entry.kind).toBe(
        "message.a",
      );

      expect(await snapshot(shared, keyB)).toEqual(beforeB);
      expect(await storageB.isOwner()).toBe(true);
    } finally {
      await Promise.all(opened.map((storage) => storage.close(context)));
    }
  });
});
