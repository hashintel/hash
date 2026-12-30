/**
 * Queries over the app's PostgreSQL tables that both the storage (`postgres-storage.ts`) and the conversation reads
 * (`postgres-conversation-reads.ts`) make: rows and pages of records, submissions by request and by answer, and
 * documents found by address and materialized from their revisions. Each runs on the pool or client it is given.
 *
 * Derived from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
import { apply } from "@earendil-works/chord/delta";
import {
  type ConversationId,
  type Cursor,
  type DocumentAddress,
  type DocumentCreate,
  type DocumentId,
  type DocumentPoint,
  type DocumentRecord,
  type EntryId,
  type Id,
  type JsonObject,
  type Page,
  type ScanOrder,
  StorageRequestError,
  type StoredDocument,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";

import { hashTextKey, type PostgresTables } from "./postgres-migrations.ts";

import type { PoolClient, QueryResultRow } from "pg";

export type Executor = Pick<PoolClient, "query">;

export const idFromNumber = <I extends Id<string>>(value: number) => value as I;
export const parseJson = <T>(value: string) => JSON.parse(value) as T;

export const all = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[],
): Promise<Row[]> => (await executor.query<Row>(sql, params)).rows;

export const get = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[],
): Promise<Row | undefined> => (await all<Row>(executor, sql, params))[0];

/** Push one parameter and return its `$n` placeholder. */
export const bind = (params: unknown[], value: unknown) => {
  params.push(value);
  return `$${params.length}`;
};

type ScanStart = { order: ScanOrder; after: number | undefined };

/**
 * A scan's order and position. A cursor continues in the order it was created with, whether the query repeats that
 * order or omits it; a different `order`, or a malformed cursor, is an invalid request.
 */
export const scanStart = (
  requested: unknown,
  cursor: Cursor | undefined,
  fallback: ScanOrder,
): ScanStart => {
  if (
    requested !== undefined &&
    requested !== "ascending" &&
    requested !== "descending"
  ) {
    throw new StorageRequestError(
      `Invalid scan order: ${JSON.stringify(requested)}`,
    );
  }
  if (cursor === undefined) {
    return { order: requested ?? fallback, after: undefined };
  }
  const { after, order: stored } = cursor;
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  if (
    stored !== undefined &&
    stored !== "ascending" &&
    stored !== "descending"
  ) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  const order = stored ?? fallback;
  if (requested !== undefined && requested !== order) {
    throw new StorageRequestError(
      `The cursor continues a ${order} scan; the query asks for ${requested}`,
    );
  }
  return { order, after };
};

export const page = <T extends { readonly id: number }>(
  values: readonly T[],
  limit: number,
  order: ScanOrder,
): Page<T, Cursor> => {
  const items = values.slice(0, limit);
  const last = items.at(-1);
  if (values.length <= limit || last === undefined) {
    return { items };
  }
  return { items, next: { after: last.id, order } };
};

/** The ID condition and `ORDER BY` direction of a table scan. */
export const scanSql = (params: unknown[], start: ScanStart) => {
  const direction = start.order === "ascending" ? "ASC" : "DESC";
  // Without a cursor no bound: a sentinel would be an ID itself, and `MAX_SAFE_INTEGER` may be stored.
  if (start.after === undefined) {
    return { clause: "true", direction };
  }
  const after = bind(params, start.after);
  return {
    clause: start.order === "ascending" ? `id > ${after}` : `id < ${after}`,
    direction,
  };
};

export const scopeColumns = (scope: DocumentRecord["scope"]) => {
  switch (scope.kind) {
    case "session":
      return { scopeKind: "session", ownerId: 0 };
    case "conversation":
      return { scopeKind: "conversation", ownerId: scope.conversationId };
    case "task":
      return { scopeKind: "task", ownerId: scope.taskId };
  }
};

/** A document address's columns, as `documents` stores and indexes them. */
export const addressParts = (address: DocumentAddress) => ({
  kind: address.kind,
  ...scopeColumns(address.scope),
  family: address.key !== undefined,
  keyValue: address.key ?? "",
});

/** `WHERE` conditions selecting one logical document address. */
const addressSql = (params: unknown[], address: DocumentAddress) => {
  const parts = addressParts(address);
  const kind = bind(params, parts.kind);
  const keyValue = bind(params, parts.keyValue);
  // The hashes select through `documents_by_address_hash`; the text itself decides.
  return [
    `${hashTextKey("kind")} = ${hashTextKey(`${kind}::text`)}`,
    `kind = ${kind}`,
    `scope_kind = ${bind(params, parts.scopeKind)}`,
    `owner_id = ${bind(params, parts.ownerId)}`,
    `family = ${bind(params, parts.family)}`,
    `${hashTextKey("key_value")} = ${hashTextKey(`${keyValue}::text`)}`,
    `key_value = ${keyValue}`,
  ].join(" AND ");
};

/** `WHERE` conditions selecting incarnations alive at one point. */
export const aliveSql = (params: unknown[], at: DocumentPoint) => {
  if (at === "current") {
    return "retired_at IS NULL";
  }
  const point = bind(params, at);
  return `created_at <= ${point} AND (retired_at IS NULL OR retired_at > ${point})`;
};

const isAliveAt = (record: DocumentRecord, at: DocumentPoint) =>
  at === "current"
    ? record.retiredAt === undefined
    : record.createdAt <= at &&
      (record.retiredAt === undefined || at < record.retiredAt);

/** Whether a document keeps only its current state: its revisions go at each new base and at retirement. */
export const isCurrentOnly = (record: DocumentRecord | DocumentCreate) =>
  record.scope.kind !== "conversation" || record.history === "latest";

export const submissionByRequestOn = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  conversationId: ConversationId,
  requestId: string,
): Promise<SubmissionRecord | undefined> => {
  const row = await get<{ record: string }>(
    executor,
    `SELECT record FROM ${tables.submissions}
      WHERE storage_id = $1 AND conversation_id = $2
        AND ${hashTextKey("request_id")} = ${hashTextKey("$3::text")} AND request_id = $3`,
    [storageId, conversationId, requestId],
  );
  return row === undefined
    ? undefined
    : parseJson<SubmissionRecord>(row.record);
};

export const doneSubmissionsAnsweringOn = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  conversationId: ConversationId,
  answers: readonly EntryId[],
): Promise<SubmissionRecord[]> =>
  answers.length === 0
    ? []
    : (
        await all<{ record: string }>(
          executor,
          `SELECT record FROM ${tables.submissions}
            WHERE storage_id = $1 AND conversation_id = $2 AND status = 'done'
              AND answer_id = ANY($3::bigint[])
            ORDER BY id`,
          [storageId, conversationId, answers],
        )
      ).map(({ record }) => parseJson<SubmissionRecord>(record));

export const findDocumentRowOn = <Row extends QueryResultRow>(
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  address: DocumentAddress,
  at: DocumentPoint,
  column: "id" | "record",
): Promise<Row | undefined> => {
  const params: unknown[] = [storageId];
  return get<Row>(
    executor,
    `SELECT ${column} FROM ${tables.documents}
      WHERE storage_id = $1 AND ${addressSql(params, address)} AND ${aliveSql(params, at)}
      ORDER BY created_at DESC LIMIT 1`,
    params,
  );
};

/**
 * Document `id` of the storage `storageId` as it was at `at`, materialized from its base and the deltas after it, all
 * read through `executor`: one transaction's client, so every revision read observes one committed state.
 */
export const materializeDocument = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  id: DocumentId,
  at: DocumentPoint,
): Promise<StoredDocument | undefined> => {
  const row = await get<{ record: string }>(
    executor,
    `SELECT record FROM ${tables.documents} WHERE storage_id = $1 AND id = $2`,
    [storageId, id],
  );
  if (row === undefined) {
    return undefined;
  }
  const record = parseJson<DocumentRecord>(row.record);
  if (at !== "current" && isCurrentOnly(record)) {
    throw new StorageRequestError(
      `Document ${id} does not retain historical content`,
    );
  }
  if (!isAliveAt(record, at)) {
    return undefined;
  }
  const upper = at === "current" ? Number.MAX_SAFE_INTEGER : at;
  type Revision = {
    seq: string;
    kind: "base" | "delta";
    /** A `BIGINT`, which `pg` returns as text. */
    version: string;
    content: string;
  };
  const base = await get<Revision>(
    executor,
    `SELECT seq, kind, version, content FROM ${tables.documentRevisions}
      WHERE storage_id = $1 AND document_id = $2 AND kind = 'base' AND seq <= $3 ORDER BY seq DESC LIMIT 1`,
    [storageId, id, upper],
  );
  if (base === undefined) {
    throw new Error(`Document ${id} is missing a required base`);
  }
  let value = parseJson<JsonObject>(base.content);
  const tail = await all<Revision>(
    executor,
    `SELECT seq, kind, version, content FROM ${tables.documentRevisions}
      WHERE storage_id = $1 AND document_id = $2 AND seq > $3 AND seq <= $4 ORDER BY seq`,
    [storageId, id, base.seq, upper],
  );
  for (const revision of tail) {
    if (revision.kind !== "delta" || revision.version !== base.version) {
      throw new Error(
        `Document ${id} crosses a stored version boundary without a base`,
      );
    }
    value = apply(value, parseJson(revision.content));
  }
  return {
    record,
    version: Number(base.version),
    value,
    deltasSinceBase: tail.length,
  };
};
