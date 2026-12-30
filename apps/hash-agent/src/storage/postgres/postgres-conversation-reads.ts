/**
 * HASH's reads of a stored conversation (`src/shared/conversation-reads.ts`) over the app's PostgreSQL schema: each
 * snapshot is one read-only repeatable-read transaction, which creates, claims and writes nothing. It reads any
 * storage by its key (`readPostgresSnapshot`), or one held open, which its `close()` then waits for
 * (`postgresSnapshotReader`).
 *
 * Derived from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
import {
  AssistantEntry,
  type ConversationDocToken,
  type ConversationId,
  type ConversationRecord,
  type DocumentAddress,
  type DocumentId,
  type EntryId,
  type EntryRecord,
  type JsonObject,
  type StoredDocument,
  type SubmissionId,
  type SubmissionRecord,
  type TaskId,
  ToolResultEntry,
} from "@earendil-works/pi-durable";

import { postgresTables } from "./postgres-migrations.ts";
import {
  all,
  bind,
  doneSubmissionsAnsweringOn,
  type Executor,
  findDocumentRowOn,
  get,
  idFromNumber,
  materializeDocument,
  page,
  parseJson,
  scanSql,
  scanStart,
  submissionByRequestOn,
} from "./postgres-queries.ts";
import {
  inTransaction,
  isTransientPostgresFailure,
  retrying,
} from "./postgres-transactions.ts";

import type {
  ConversationSnapshot,
  ConversationSnapshotReader,
  StoredTask,
} from "../../shared/conversation-reads.ts";
import type {
  PostgresStorage,
  PostgresStorageOptions,
} from "./postgres-storage.ts";

const documentValue = <T extends JsonObject>(
  { definition }: ConversationDocToken<T>,
  stored: StoredDocument,
): Readonly<T> => {
  const { record, version, value } = stored;
  if (record.kind !== definition.kind) {
    throw new Error(
      `Document ${record.id} is a ${record.kind}, not a ${definition.kind}.`,
    );
  }
  if (version === definition.version) {
    return value as T;
  }
  if (version > definition.version || definition.migrate === undefined) {
    throw new Error(
      `Document ${record.id} (${record.kind}) is at version ${version}, which version ${definition.version} cannot read.`,
    );
  }
  return definition.migrate(value, version);
};

/**
 * Run `read` on one read-only repeatable-read snapshot of the storage `key`, on one client of the pool for the whole
 * transaction: `absent` when the storage has no row, which creates, claims or writes nothing. A transient failure
 * retries the whole transaction, `read` included, so `read` must only read.
 */
export const readPostgresSnapshot = async <T>(
  options: PostgresStorageOptions & {
    /**
     * Ends the read: a checkout still waited for is left (`checkout`), no statement starts after it, and a statement in
     * flight is let finish, then the transaction is rolled back and its client released before the read rejects.
     */
    readonly signal?: AbortSignal;
  },
  read: (snapshot: ConversationSnapshot) => Promise<T>,
): Promise<
  { readonly kind: "absent" } | { readonly kind: "present"; readonly value: T }
> => {
  const tables = postgresTables(options.schema);
  const { signal } = options;
  return retrying(
    () =>
      inTransaction(
        options.pool,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        async (rawClient) => {
          // Every statement of the read is checked against the abort before it starts and once it ends.
          const client: Executor = {
            query: (async (...args: [string, unknown[]]) => {
              signal?.throwIfAborted();
              const result = await rawClient.query(...args);
              signal?.throwIfAborted();
              return result;
            }) as Executor["query"],
          };
          // The transaction's snapshot is taken by this, its first statement.
          const storage = await get<{
            storage_id: string;
            owner_token: string;
            next_seq: string;
          }>(
            client,
            `SELECT storage_id, owner_token, next_seq FROM ${tables.storages} WHERE storage_key = $1`,
            [options.key],
          );
          if (storage === undefined) {
            return { kind: "absent" } as const;
          }
          const storageId = storage.storage_id;
          const queryRecords = async <R>(sql: string, params: unknown[]) =>
            (await all<{ record: string }>(client, sql, params)).map((row) =>
              parseJson<R>(row.record),
            );
          const recordMap = async <
            Id extends number,
            R extends { readonly id: Id },
          >(
            table: string,
            ids: readonly Id[],
          ): Promise<ReadonlyMap<Id, R>> =>
            ids.length === 0
              ? new Map()
              : new Map(
                  (
                    await queryRecords<R>(
                      `SELECT record FROM ${table} WHERE storage_id = $1 AND id = ANY($2::bigint[])`,
                      [storageId, ids],
                    )
                  ).map((row) => [row.id, row]),
                );
          const readDocument = async (address: DocumentAddress) => {
            const row = await findDocumentRowOn<{ id: string }>(
              client,
              tables,
              storageId,
              address,
              "current",
              "id",
            );
            return row === undefined
              ? undefined
              : materializeDocument(
                  client,
                  tables,
                  storageId,
                  idFromNumber<DocumentId>(Number(row.id)),
                  "current",
                );
          };
          const snapshot: ConversationSnapshot = {
            seq: Number(storage.next_seq) - 1,
            ownerToken: storage.owner_token,
            submissionsByIds: (ids) =>
              recordMap<SubmissionId, SubmissionRecord>(
                tables.submissions,
                ids,
              ),
            tasks: (ids) => recordMap<TaskId, StoredTask>(tables.tasks, ids),
            entriesByKinds: (conversationId, kinds, from, through) =>
              queryRecords<EntryRecord>(
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2
                    AND kind = ANY($3::text[]) AND id >= $4 AND id <= $5
                  ORDER BY id ASC`,
                [storageId, conversationId, kinds, from ?? 0, through],
              ),
            latestEntry: async (
              conversationId,
              kind,
              { before, withKey, withoutKey },
            ) => {
              const params: unknown[] = [storageId, conversationId, kind];
              const below =
                before === undefined ? "" : `AND id < ${bind(params, before)}`;
              const having =
                withKey === undefined
                  ? ""
                  : `AND strpos(record, ${bind(params, `${JSON.stringify(withKey)}:`)}) > 0`;
              const lacking =
                withoutKey === undefined
                  ? ""
                  : `AND strpos(record, ${bind(params, `${JSON.stringify(withoutKey)}:`)}) = 0`;
              const [latest] = await queryRecords<EntryRecord>(
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2 AND kind = $3
                    ${below} ${having} ${lacking}
                  ORDER BY id DESC LIMIT 1`,
                params,
              );
              return latest;
            },
            latestHeadMarker: async (conversationId, at) => {
              const params: unknown[] = [storageId, conversationId];
              const bound =
                at === undefined ? "" : `AND id <= ${bind(params, at)}`;
              const rows = await all<{ record: string }>(
                client,
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2
                    AND head IS NOT NULL ${bound}
                  ORDER BY id DESC LIMIT 1`,
                params,
              );
              return rows[0] === undefined
                ? undefined
                : parseJson<EntryRecord>(rows[0].record);
            },
            conversation: async (id) =>
              (
                await recordMap<ConversationId, ConversationRecord>(
                  tables.conversations,
                  [id],
                )
              ).get(id),
            entries: (ids) =>
              recordMap<EntryId, EntryRecord>(tables.entries, ids),
            submissionByRequest: (conversationId, requestId) =>
              submissionByRequestOn(
                client,
                tables,
                storageId,
                conversationId,
                requestId,
              ),
            completedToolResults: async (query, limit, cursor) => {
              const params: unknown[] = [
                storageId,
                query.conversationId,
                ToolResultEntry.kind,
                query.minEntryId,
              ];
              const maxAssistant =
                query.maxAssistantId === undefined
                  ? ""
                  : `AND t.assistant_id <= ${bind(params, query.maxAssistantId)}`;
              const stopAtNextUser =
                query.stopAtNextUser === undefined
                  ? ""
                  : `AND e.id < COALESCE((SELECT MIN(u.id) FROM ${tables.entries} u
                      WHERE u.storage_id = $1 AND u.conversation_id = $2
                        AND u.kind = ${bind(params, query.stopAtNextUser.kind)}
                        AND u.id > ${bind(params, query.stopAtNextUser.after)}), 9223372036854775807::bigint)`;
              const keyset =
                cursor === undefined
                  ? ""
                  : `AND (t.assistant_id, e.by_task_id) < (${bind(params, cursor.assistantId)}, ${bind(params, cursor.taskId)})`;
              const rows = await all<{
                record: string;
                assistant_id: string;
              }>(
                client,
                `SELECT e.record, t.assistant_id
                  FROM ${tables.entries} e
                  JOIN ${tables.tasks} t
                    ON t.storage_id = e.storage_id AND t.id = e.by_task_id
                  WHERE e.storage_id = $1 AND e.conversation_id = $2
                    AND e.kind = $3 AND e.id >= $4 AND t.assistant_id >= $4
                    ${maxAssistant} ${stopAtNextUser} ${keyset}
                  ORDER BY t.assistant_id DESC, e.by_task_id DESC
                  LIMIT ${bind(params, limit + 1)}`,
                params,
              );
              const items = rows
                .slice(0, limit)
                .map(({ record, assistant_id }) => ({
                  entry: parseJson<EntryRecord>(record),
                  assistantId: idFromNumber<EntryId>(Number(assistant_id)),
                }));
              const last = items.at(-1);
              return rows.length <= limit ||
                last === undefined ||
                last.entry.byTaskId === undefined
                ? { items }
                : {
                    items,
                    next: {
                      assistantId: last.assistantId,
                      taskId: last.entry.byTaskId,
                    },
                  };
            },
            exchangeAssistants: async (conversationId, answerIds) => {
              const grouped = new Map<EntryId, EntryRecord[]>();
              if (answerIds.length === 0) {
                return grouped;
              }
              const rows = await all<{ answer_id: string; record: string }>(
                client,
                `WITH targets(answer_id) AS (SELECT unnest($3::bigint[])),
                  bounds AS (
                    SELECT t.answer_id,
                      COALESCE(
                        (SELECT MAX(u.id) FROM ${tables.entries} u
                          WHERE u.storage_id = $1 AND u.conversation_id = $2
                            AND u.is_send AND u.id < t.answer_id),
                        0
                      ) AS opened_id
                    FROM targets t
                  )
                  SELECT b.answer_id, e.record
                  FROM bounds b
                  JOIN ${tables.entries} e
                    ON e.storage_id = $1 AND e.conversation_id = $2
                      AND e.kind = $4 AND e.id > b.opened_id AND e.id <= b.answer_id
                  ORDER BY b.answer_id ASC, e.id ASC`,
                [storageId, conversationId, answerIds, AssistantEntry.kind],
              );
              for (const { answer_id, record } of rows) {
                const key = idFromNumber<EntryId>(Number(answer_id));
                const list = grouped.get(key);
                const entry = parseJson<EntryRecord>(record);
                if (list === undefined) {
                  grouped.set(key, [entry]);
                } else {
                  list.push(entry);
                }
              }
              return grouped;
            },
            ledgerEntries: async (conversationId) => {
              const rows = await all<{
                record: string;
                assistant_id: string | null;
              }>(
                client,
                `SELECT id, record, NULL::bigint AS assistant_id
                  FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2 AND is_send
                  UNION ALL
                  SELECT e.id, e.record, t.assistant_id
                  FROM ${tables.entries} e
                  JOIN ${tables.tasks} t
                    ON t.storage_id = e.storage_id AND t.id = e.by_task_id
                  WHERE e.storage_id = $1 AND e.conversation_id = $2
                    AND e.is_ledger_commit AND t.assistant_id IS NOT NULL
                  ORDER BY id ASC`,
                [storageId, conversationId],
              );
              return rows.map(({ record, assistant_id }) => {
                const entry = parseJson<EntryRecord>(record);
                return assistant_id === null
                  ? { entry }
                  : {
                      entry,
                      assistantId: idFromNumber<EntryId>(Number(assistant_id)),
                    };
              });
            },
            inputSubmissions: (conversationId) =>
              queryRecords<SubmissionRecord>(
                `SELECT record FROM ${tables.submissions}
                  WHERE storage_id = $1 AND conversation_id = $2 AND type = 'input'
                  ORDER BY id ASC`,
                [storageId, conversationId],
              ),
            liveTasks: (conversationId) =>
              queryRecords<StoredTask>(
                `SELECT record FROM ${tables.tasks}
                  WHERE storage_id = $1 AND conversation_id = $2 AND status <> 'terminal'
                  ORDER BY id`,
                [storageId, conversationId],
              ),
            scanSubmissionsDescending: async (query, limit, cursor) => {
              const start = scanStart("descending", cursor, "descending");
              const params: unknown[] = [storageId];
              const scan = scanSql(params, start);
              const typeFilter =
                query.types === undefined
                  ? ""
                  : `AND type = ANY(${bind(params, query.types)}::text[])`;
              return page(
                await queryRecords<SubmissionRecord>(
                  `SELECT record FROM ${tables.submissions}
                    WHERE storage_id = $1 AND conversation_id = ${bind(params, query.conversationId)}
                      AND status = ANY(${bind(params, query.statuses)}::text[]) ${typeFilter} AND ${scan.clause}
                    ORDER BY id DESC LIMIT ${bind(params, limit + 1)}`,
                  params,
                ),
                limit,
                "descending",
              );
            },
            doneSubmissionsAnswering: (conversationId, answers) =>
              doneSubmissionsAnsweringOn(
                client,
                tables,
                storageId,
                conversationId,
                answers,
              ),
            document: readDocument,
            doc: async (token, conversationId) => {
              const stored = await readDocument({
                kind: token.definition.kind,
                scope: { kind: "conversation", conversationId },
              });
              return stored === undefined
                ? token.definition.initial()
                : documentValue(token, stored);
            },
          };
          const value = await read(snapshot);
          signal?.throwIfAborted();
          return { kind: "present", value } as const;
        },
        undefined,
        signal,
      ),
    (error) => signal?.aborted !== true && isTransientPostgresFailure(error),
    undefined,
  );
};

/** Snapshots of the open `storage`, each tracked under its `close()`. */
export const postgresSnapshotReader = (
  storage: PostgresStorage,
): ConversationSnapshotReader => ({
  readSnapshot: (read, context) =>
    storage.trackSnapshot(async (source) => {
      const result = await readPostgresSnapshot(source, read);
      if (result.kind === "absent") {
        throw new Error(`No storage for ${JSON.stringify(source.key)}.`);
      }
      return result.value;
    }, context),
});
