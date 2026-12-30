/**
 * The process's writers: at most one writable Harness per conversation storage, sharing one `Registry` of the HASH
 * agent. Two concurrent cold opens for one key share a single open; retired, closing or failed writers become
 * unavailable synchronously and each Harness closes once. Followers (`follow`) are notified synchronously when a
 * writer opens, before it resumes work: whatever its storage holds unfinished, whether a request or the server's start
 * (`recover-conversations.ts`) opened it.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  type Report,
} from "@earendil-works/pi-durable";

import { hashAgent } from "../agent/hash-agent.ts";
import { withConversationSnapshotReader } from "../shared/conversation-reads.ts";
import { refusingModels } from "../shared/refused-request.ts";
import { postgresSnapshotReader } from "../storage/postgres/postgres-conversation-reads.ts";
import {
  openPostgresStorage,
  type PostgresStorage,
} from "../storage/postgres/postgres-storage.ts";

import type { Models } from "@earendil-works/pi-ai";
import type { Pool } from "pg";

/** The registry is closing or closed: no conversation is opened or handed out. */
export class ConversationRegistryClosed extends Error {
  constructor() {
    super("The conversation registry is closed.");
    this.name = "ConversationRegistryClosed";
  }
}

/** A conversation's writer: its Harness and the storage it writes. */
export type ConversationWriter = {
  readonly harness: Harness;
  readonly storage: PostgresStorage;
};

/** The writer awaited was retired or closed before the request could use it; a retry opens a new one. */
export class ConversationWriterUnavailable extends Error {
  constructor() {
    super("The conversation's writer is closing.");
    this.name = "ConversationWriterUnavailable";
  }
}

type Entry = {
  readonly key: string;
  readonly opening: Promise<ConversationWriter>;
  /** Its writer, once opened. */
  writer?: ConversationWriter;
};

type ConversationRegistryOptions = {
  readonly pool: Pool;
  readonly schema: string;
  readonly models: Models;
  /** Told each Pi Durable report of a conversation's Harness, with its storage key. */
  readonly onReport: (storageKey: string, report: Report) => void;
  /** Told a retired writer's detached close failed, with its storage key. */
  readonly onCloseError: (storageKey: string, error: unknown) => void;
};

export type ConversationRegistry = ReturnType<
  typeof createConversationRegistry
>;

export const createConversationRegistry = ({
  pool,
  schema,
  models,
  onReport,
  onCloseError,
}: ConversationRegistryOptions) => {
  const registry = createRegistry();
  registry.install(hashAgent);
  /** The available entry of each key. */
  const slots = new Map<string, Entry>();
  /** Every entry not yet closed, unavailable ones included, so `close()` reaches each. */
  const live = new Set<Entry>();
  /** The entry of each opened Harness. */
  const entries = new WeakMap<Harness, Entry>();
  /** Entries whose writer must not be handed out or used again. */
  const unavailable = new WeakSet<Entry>();
  /** Each entry's one close, once started. */
  const closings = new WeakMap<Entry, Promise<void>>();
  let sealed = false;
  /** Read through a call, so a check after an `await` is not narrowed to the value before it. */
  const isSealed = () => sealed;
  let draining: Promise<void> | undefined;
  /** Who `follow`s each key. */
  const followers = new Map<string, Set<() => void>>();

  const isAvailableEntry = (entry: Entry | undefined) =>
    entry !== undefined && !unavailable.has(entry);

  const markUnavailable = (entry: Entry) => {
    unavailable.add(entry);
    if (slots.get(entry.key) === entry) {
      slots.delete(entry.key);
    }
  };

  /** Mark the entry unavailable, then close its Harness once, whatever asks first. A failed open closes nothing. */
  const closeEntry = (entry: Entry): Promise<void> => {
    markUnavailable(entry);
    let closing = closings.get(entry);
    if (closing === undefined) {
      closing = entry.opening
        .then(
          ({ harness }) => harness.close(BACKGROUND_CONTEXT),
          () => {
            // A failed open left nothing to close.
          },
        )
        .finally(() => live.delete(entry));
      closings.set(entry, closing);
    }
    return closing;
  };

  const open = async (
    key: string,
    entry: () => Entry,
  ): Promise<ConversationWriter> => {
    const storage = await openPostgresStorage({ pool, schema, key });
    let harness: Harness;
    try {
      harness = await Harness.open(
        storage,
        {
          models: refusingModels(models),
          registry,
          onReport: (report) => {
            onReport(key, report);
          },
          // Sends queued behind a failed run settle with it. A run whose task faults skips this: they stay queued, and
          // the next send places them.
          settings: { afterFailedRun: "withdraw" },
        },
        withConversationSnapshotReader(
          postgresSnapshotReader(storage),
          BACKGROUND_CONTEXT,
        ),
      );
    } catch (error) {
      await storage.close(BACKGROUND_CONTEXT).catch(() => {
        // The open's failure is the one to tell.
      });
      throw error;
    }
    const writer = { harness, storage };
    const opened = entry();
    entries.set(harness, opened);
    opened.writer = writer;
    // Before the writer resumes its work, so a follower that attaches to it now misses none of its commits.
    for (const listener of followers.get(key) ?? []) {
      try {
        listener();
      } catch {
        // A follower only marks itself; its failure is not the open's.
      }
    }
    void harness.closed.then((end) => {
      // Closed by this registry, or failed: either way it can no longer serve.
      markUnavailable(entry());
      if (end.kind === "failed") {
        live.delete(entry());
      }
    });
    harness.resume();
    return writer;
  };

  return {
    get sealed() {
      return sealed;
    },

    /** Whether `writer` may still serve: handed out by this registry, and not retired, closing or ended. */
    isAvailable: (writer: ConversationWriter) =>
      !sealed && isAvailableEntry(entries.get(writer.harness)),

    /**
     * The open writer of `key`'s storage, if one is open or opening and available. Opens nothing; awaits an open in
     * flight. `undefined` when there is none, its open failed, or it became unavailable meanwhile.
     */
    peek: async (key: string): Promise<ConversationWriter | undefined> => {
      const entry = slots.get(key);
      if (entry === undefined || sealed) {
        return undefined;
      }
      const writer = await entry.opening.catch(() => undefined);
      return isAvailableEntry(entry) && !isSealed() ? writer : undefined;
    },

    /**
     * The opened writer of `key`'s storage, now, if it is available: `undefined` while none is open, while one is still
     * opening, and once the registry is sealed. Opens and awaits nothing.
     */
    current: (key: string): ConversationWriter | undefined => {
      const entry = slots.get(key);
      return entry !== undefined && isAvailableEntry(entry) && !sealed
        ? entry.writer
        : undefined;
    },

    /**
     * Call `listener` synchronously each time a writer of `key`'s storage opens, once `current(key)` returns it and
     * before it resumes any work. The listener must not throw or await; it may only take note. Returns how to stop.
     */
    follow: (key: string, listener: () => void): (() => void) => {
      let keyed = followers.get(key);
      if (keyed === undefined) {
        keyed = new Set();
        followers.set(key, keyed);
      }
      const ownListener = () => {
        listener();
      };
      keyed.add(ownListener);
      return () => {
        keyed.delete(ownListener);
        if (keyed.size === 0 && followers.get(key) === keyed) {
          followers.delete(key);
        }
      };
    },

    /**
     * The writer of `key`'s storage. With none available, opens one unconditionally (stamping a fresh owner token); a
     * writer open or opening is shared as it is. Throws `ConversationRegistryClosed` once the registry is sealed,
     * `ConversationWriterUnavailable` when the writer became unavailable while the request awaited it, and the open's
     * error when it fails.
     */
    acquire: async (key: string): Promise<ConversationWriter> => {
      if (sealed) {
        throw new ConversationRegistryClosed();
      }
      let entry = slots.get(key);
      if (entry === undefined) {
        const created: Entry = {
          key,
          opening: open(key, () => created),
        };
        created.opening.catch(() => {
          markUnavailable(created);
          live.delete(created);
        });
        entry = created;
        slots.set(key, created);
        live.add(created);
      }
      const writer = await entry.opening;
      if (isSealed()) {
        throw new ConversationRegistryClosed();
      }
      if (!isAvailableEntry(entry)) {
        throw new ConversationWriterUnavailable();
      }
      return writer;
    },

    /**
     * Retire `writer`, found unusable (fenced) by its caller: it is unavailable at once, a later `acquire` opens a new
     * one, and its Harness closes once, detached; a failure of that close goes to `onCloseError`.
     */
    retire: (writer: ConversationWriter) => {
      const entry = entries.get(writer.harness);
      if (entry === undefined) {
        return;
      }
      closeEntry(entry).catch((error: unknown) => {
        onCloseError(entry.key, error);
      });
    },

    /**
     * Seal the registry, making every writer unavailable at once, then close each once its open settles. Calls share
     * one drain, which rejects with the closes that failed once every close has settled.
     */
    close: (): Promise<void> => {
      sealed = true;
      draining ??= Promise.allSettled([...live].map(closeEntry)).then(
        (results) => {
          slots.clear();
          const failures = results.flatMap((result) =>
            result.status === "rejected" ? [result.reason as unknown] : [],
          );
          if (failures.length > 0) {
            throw new AggregateError(
              failures,
              "Closing the conversation writers failed.",
            );
          }
        },
      );
      return draining;
    },

    /** How many writers are open or opening, unavailable ones not yet closed included. */
    get size() {
      return live.size;
    },
  };
};
