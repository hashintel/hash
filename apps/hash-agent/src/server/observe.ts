/**
 * One observation of a conversation: a pull-paced async generator of complete SSE frames, each a replacement of the
 * whole public record (`public-conversation.ts`) read from one consistent stored snapshot, or a heartbeat comment.
 *
 * Stored facts are the only source. Notifications only invalidate: the conversation's writer in this process, when it
 * has one, publishes each stored commit (`observeCommits`), and the registry tells when a writer opens (`follow`). Each
 * synchronous callback only marks the observation dirty and wakes it; one serial loop then rereads until current. The
 * observation follows a writer before it reads, so no commit stored after a read goes unnoticed. A read whose snapshot
 * is older than a commit published meanwhile is followed at once by another. Equal frames are not sent again.
 *
 * The binding is checked on every read, before anything is yielded: a mismatched or absent binding throws
 * `ObserveForbidden` before the first frame (and ends the observation after it). A storage without a root conversation
 * yields one `absent` frame then ends. A stale or ended followed writer throws `ConversationUnavailable` before the
 * first frame (retiring it if fenced) and ends the observation after it.
 */
import { readPostgresSnapshot } from "../storage/postgres/postgres-conversation-reads.ts";
import {
  type ConversationRegistry,
  type ConversationWriter,
} from "./conversation-registry.ts";
import { type ConversationBinding, snapshotRootFor } from "./hash-entry.ts";
import {
  encodeConversationFrame,
  type PublicSendReceipt,
  readConversationFrame,
} from "./public-conversation.ts";
import { ConversationUnavailable } from "./submit.ts";

import type { ConversationSnapshot } from "../shared/conversation-reads.ts";
import type { CommitObservation } from "@earendil-works/pi-durable";
import type { Pool } from "pg";

/** An SSE comment that keeps an idle stream's connection open; no client event. */
const heartbeatFrame = ": heartbeat\n\n";

/** The conversation's binding refuses this observer; nothing about it was sent. */
export class ObserveForbidden extends Error {
  constructor() {
    super("The conversation's binding refuses this observer.");
    this.name = "ObserveForbidden";
  }
}

type ObserveOptions = {
  /** Where the conversation is stored. */
  readonly key: string;
  /** The conversation's ID as its client names it. */
  readonly conversationId: string;
  readonly binding: ConversationBinding;
  readonly conversations: ConversationRegistry;
  readonly pool: Pool;
  readonly schema: string;
  /** Ends the observation, settling whatever it awaits. */
  readonly signal: AbortSignal;
  /** How long a wait lasts before a heartbeat comment. */
  readonly heartbeatMs: number;
};

const absentFrame = (conversationId: string) =>
  encodeConversationFrame({
    conversationId,
    state: "absent",
    window: { olderRowsOmitted: false },
    messages: [],
    sendReceipts: Object.create(null) as Record<string, PublicSendReceipt>,
    settlements: [],
  });

const readObservation = async (
  snapshot: ConversationSnapshot,
  conversationId: string,
  binding: ConversationBinding,
) => {
  const root = await snapshotRootFor(snapshot, binding);
  if (root === "absent") {
    return { kind: "absent" } as const;
  }
  if (root === "forbidden") {
    return { kind: "forbidden" } as const;
  }
  const { frame } = await readConversationFrame(
    snapshot,
    root.id,
    conversationId,
  );
  return {
    kind: "content",
    frame,
    seq: snapshot.seq,
    ownerToken: snapshot.ownerToken,
  } as const;
};

/**
 * The frames of the conversation stored under `key`, as `binding` may observe it.
 *
 * @yields Each changed replacement frame, or a heartbeat comment.
 */
export async function* observeConversation({
  key,
  conversationId,
  binding,
  conversations,
  pool,
  schema,
  signal,
  heartbeatMs,
}: ObserveOptions): AsyncGenerator<string, void, undefined> {
  let dirty = true;
  let writerChanged = true;
  let writerEnded = false;
  let publishedSeq = -1;
  let readSeq = -1;
  let wake: (() => void) | undefined;

  const trigger = () => {
    wake?.();
  };
  const hasWriterChanged = () => writerChanged;
  const hasWriterEnded = () => writerEnded;
  const pending = () => dirty || writerChanged || writerEnded;
  const followWriter = (writer: ConversationWriter): CommitObservation => {
    writerEnded = false;
    publishedSeq = -1;
    return writer.harness.observeCommits({
      advance: ({ seq }) => {
        publishedSeq = Math.max(publishedSeq, seq);
        if (seq > readSeq) {
          dirty = true;
          trigger();
        }
      },
      end: () => {
        writerEnded = true;
        trigger();
      },
    });
  };
  const waitForNotice = (ms: number) =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        resolve(false);
      }, ms);
      wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
    }).finally(() => {
      wake = undefined;
    });

  /** Read through a call, so a check after an `await` or `yield` is not narrowed to the value before it. */
  const aborted = () => signal.aborted;
  signal.addEventListener("abort", trigger, { once: true });

  const read = async () => {
    try {
      return await readPostgresSnapshot(
        { pool, schema, key, signal },
        (snapshot) => readObservation(snapshot, conversationId, binding),
      );
    } catch (error) {
      if (aborted()) {
        return undefined;
      }
      throw error;
    }
  };

  let followed: ConversationWriter | undefined;
  let observation: CommitObservation | undefined;
  let stopFollowing: (() => void) | undefined;
  const detach = () => {
    observation?.detach();
    observation = undefined;
  };

  try {
    stopFollowing = conversations.follow(key, () => {
      writerChanged = true;
      dirty = true;
      trigger();
    });
    let first = true;
    let lastFrame: string | undefined;
    while (!aborted()) {
      if (writerChanged) {
        writerChanged = false;
        const writer = conversations.current(key);
        if (writer !== followed) {
          detach();
          followed = writer;
          observation = writer === undefined ? undefined : followWriter(writer);
        }
      }
      if (hasWriterEnded()) {
        if (first) {
          throw new ConversationUnavailable(new Error("The writer ended."));
        }
        return;
      }
      dirty = false;

      // oxlint-disable-next-line eslint/no-await-in-loop -- One read at a time, each after the last frame was taken.
      const outcome = await read();
      if (outcome === undefined) {
        return;
      }
      if (outcome.kind === "absent" || outcome.value.kind === "absent") {
        if (first) {
          yield absentFrame(conversationId);
        }
        return;
      }
      const observed = outcome.value;
      if (observed.kind === "forbidden") {
        if (first) {
          throw new ObserveForbidden();
        }
        return;
      }
      const fenced =
        followed !== undefined &&
        !followed.storage.holdsOwnerToken(observed.ownerToken);
      if (
        followed !== undefined &&
        (fenced || hasWriterEnded() || !conversations.isAvailable(followed))
      ) {
        if (hasWriterChanged()) {
          dirty = true;
          continue;
        }
        if (first) {
          if (fenced) {
            conversations.retire(followed);
          }
          throw new ConversationUnavailable(
            new Error("The conversation's writer is stale."),
          );
        }
        return;
      }
      readSeq = observed.seq;
      if (publishedSeq > observed.seq) {
        dirty = true;
      }
      first = false;
      if (observed.frame !== lastFrame) {
        lastFrame = observed.frame;
        yield observed.frame;
      }

      while (!pending() && !aborted()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- One wait at a time; a heartbeat when it times out.
        const woken = await waitForNotice(heartbeatMs);
        if (!woken && !pending() && !aborted()) {
          yield heartbeatFrame;
        }
      }
    }
  } finally {
    stopFollowing?.();
    detach();
    signal.removeEventListener("abort", trigger);
  }
}
