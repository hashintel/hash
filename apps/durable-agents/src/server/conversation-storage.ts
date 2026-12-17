import { createPostgresTables } from "../storage/postgres/postgres-migrations";
/**
 * Where a conversation's Harness keeps its state: one storage per
 * conversation, which can say whether it still owns what it opened.
 */
import {
  claimPostgresStorage,
  migratePostgresSchema,
  openPostgresStorage,
  type WakeRecord,
} from "../storage/postgres/postgres-storage";
import {
  postgresProcessHeartbeat,
  postgresWakes,
} from "../storage/postgres/postgres-wakes";

import type { Storage, Wake } from "@earendil-works/pi-durable";
import type { Pool } from "pg";

/** A conversation's storage, and whether it still owns it: a later opener elsewhere takes ownership. */
export type OwnedStorage = Storage & {
  isOwner(): Promise<boolean>;
  /**
   * Record when the conversation next needs a running process
   * (`HarnessOptions.onWake`), for a process that does not have it open to
   * find; a storage that lost ownership records nothing. `wake` reflects every
   * commit through `seenSeq`, the last the Harness published. Absent, with
   * `committedSeq`, where nothing looks for it.
   */
  recordWake?(wake: Wake, seenSeq: number): Promise<WakeRecord>;
  /** The seq of the newest commit the storage knows is stored. */
  committedSeq?(): number;
};

/**
 * Open a conversation's storage, taking ownership of it; with `readOnly`,
 * without taking it, for a read-only Harness, never owning (`isOwner` false).
 */
export type OpenConversationStorage = (
  conversationId: string,
  options?: { readonly readOnly?: boolean },
) => Promise<OwnedStorage>;

/**
 * Open an existing conversation's storage, taking ownership only while no
 * live process owns it: none does, this process does, or its owner's
 * heartbeat is older than `staleMs`. `undefined`, with nothing written, when
 * a live process owns it or it does not exist.
 */
export type ClaimConversationStorage = (
  conversationId: string,
  options: { readonly staleMs: number },
) => Promise<OwnedStorage | undefined>;

/** Whether a conversation's storage exists, creating nothing. */
export type ConversationStorageExists = (
  conversationId: string,
) => Promise<boolean>;

/** The Postgres schema holding every conversation's storage. */
export const conversationsSchema = "durable_agents";

/**
 * Each conversation a storage keyed by its id, in the shared tables of
 * `schema`, every one opened on the process's shared `pool`. The id is the
 * key as it is, so the rows say which conversation they belong to.
 * `ownerProcess` names this process as each storage's owner, for the sweep of
 * another process to tell whether it is still alive (`postgresWakes`).
 */
export const postgresConversationStorage =
  (
    pool: Pool,
    schema: string = conversationsSchema,
    ownerProcess?: string,
  ): OpenConversationStorage =>
  (conversationId, { readOnly } = {}) =>
    openPostgresStorage({
      pool,
      schema,
      key: conversationId,
      readOnly,
      ownerProcess,
    });

/** `postgresConversationStorage`'s storages, claimed (`claimPostgresStorage`) in the name of `ownerProcess`. */
export const postgresConversationClaim =
  (
    pool: Pool,
    ownerProcess: string,
    schema: string = conversationsSchema,
  ): ClaimConversationStorage =>
  (conversationId, { staleMs }) =>
    claimPostgresStorage({
      pool,
      schema,
      key: conversationId,
      ownerProcess,
      staleMs,
    });

/**
 * The conversations in `schema` whose IDs start with `keyPrefix` that need a
 * running process, as `processId` looks for them (`postgresWakes`).
 */
export const postgresConversationWakes = (
  pool: Pool,
  options: { readonly processId: string; readonly keyPrefix: string },
  schema: string = conversationsSchema,
) => postgresWakes({ pool, schema, ...options });

/** The heartbeat of `processId`, which keeps other processes' sweeps off the conversations it owns in `schema`. */
export const postgresConversationHeartbeat = (
  pool: Pool,
  processId: string,
  schema: string = conversationsSchema,
) => postgresProcessHeartbeat({ pool, schema, processId });

/**
 * Bring `schema` to the current tables (`migratePostgresSchema`): the server
 * does it once as it starts, before it listens, so no request issues DDL and a
 * read (`postgresConversationExists`, a read-only open) finds the tables.
 */
export const migrateConversationsSchema = (
  pool: Pool,
  schema: string = conversationsSchema,
) => migratePostgresSchema({ pool, schema });

/**
 * Whether a conversation's storage row exists: one read, creating no storage
 * and issuing no DDL, in a schema `migrateConversationsSchema` has migrated.
 */
export const postgresConversationExists = (
  pool: Pool,
  schema: string = conversationsSchema,
): ConversationStorageExists => {
  const tables = createPostgresTables(schema);
  return async (conversationId) =>
    (
      await pool.query(
        `SELECT 1 FROM ${tables.durableStorages} WHERE storage_key = $1`,
        [conversationId],
      )
    ).rowCount === 1;
};
