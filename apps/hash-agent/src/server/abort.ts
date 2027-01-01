/**
 * Stop of a conversation the request's actor owns: every live run of its root conversation is marked aborted and every
 * input still queued is withdrawn, in one commit of its writer, and the answer is that commit's decision: whether this
 * stop found work to stop (`stop-requested`, a withdrawn queued input included) or none (`already-settled`). It never
 * waits for the stopped work to end: a tool or model that ignores its cancellation for a while unwinds under the
 * writer, which the registry owns and its close drains.
 *
 * Authorization comes first, as for a send, and claims nothing: through the open writer when there is one, otherwise
 * from one read-only repeatable-read snapshot of the stored conversation (`readPostgresSnapshot`), which reads its
 * root, its binding and its work together. No storage, or one without a root conversation yet, has nothing to stop:
 * `already-settled`, creating nothing. A binding other than the request's refuses it. Work is a live run of the root
 * conversation, marked or not, running or cut off by a restart, or a queued input; with none, the snapshot is the
 * decision, `already-settled`, and nothing is claimed. With work, the conversation's writer is acquired and decides
 * afresh.
 *
 * A closing registry is never an answer about the conversation: before any read, after the snapshot and after the
 * decision, a registry sealed for close, or a writer no longer available, makes the stop retryable
 * (`ConversationUnavailable`) rather than settled.
 *
 * The decision is measured, not inferred. On the writer's line, which runs one job at a time in order, three jobs are
 * queued at once, with nothing awaited between them: an inspection, Pi Durable's `Conversation.abort()`, whose commit
 * marks and withdraws, and a second inspection. Nothing else runs between them, so the first inspection is what the
 * stop's commit found and the second what it left: the live runs it marked (or found marked by an earlier stop, still
 * unwinding) and the queued inputs it withdrew. `abort()` then waits for the conversation to be idle; that wait alone is
 * cancelled, with a reason of this call's own, once the second inspection has answered, and `abort()`'s outcome is
 * consumed: any rejection but that cancellation is the stop's failure. A writer may decide from memory and store
 * nothing (nothing to stop, or every run marked already), so the storage's owner token is confirmed last: a writer that
 * lost its storage to another answers as unavailable, never from its own memory.
 */
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationId,
  type Cursor,
  type HarnessInspection,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";

import { readPostgresSnapshot } from "../storage/postgres/postgres-conversation-reads.ts";
import { PostgresStorageFenced } from "../storage/postgres/postgres-storage.ts";
import {
  ConversationRegistryClosed,
  type ConversationWriter,
  ConversationWriterUnavailable,
} from "./conversation-registry.ts";
import {
  type ConversationBinding,
  harnessRootFor,
  snapshotRootFor,
} from "./hash-entry.ts";
import {
  ConversationUnavailable,
  type SubmitOptions,
  unavailableOr,
} from "./submit.ts";

import type { ConversationSnapshot } from "../shared/conversation-reads.ts";

const context = BACKGROUND_CONTEXT;

type AbortStatus = "stop-requested" | "already-settled";

type AbortOutcome =
  | { readonly kind: "decided"; readonly status: AbortStatus }
  | { readonly kind: "forbidden" };

type AbortOptions = Pick<SubmitOptions, "pool" | "schema" | "conversations">;

/** Why this stop's wait for idleness was cancelled: its decision is known, and the unwinding is the writer's. */
class StopDecided extends Error {
  constructor() {
    super("The stop's decision is stored; its wait for idleness is released.");
    this.name = "StopDecided";
  }
}

/**
 * Whether `task` is a run a stop of `rootId` reaches: a task of that conversation's own that is not background. Work a
 * run owns (a child task, a conversation its task owns) keeps the run live until it ends, so these alone say whether
 * there is work.
 */
const isRunOf = (
  task: {
    readonly conversationId: ConversationId;
    readonly owner?: unknown;
    readonly background: boolean;
  },
  rootId: ConversationId,
) =>
  task.conversationId === rootId &&
  task.owner === undefined &&
  !task.background;

/** The live runs a stop of `rootId` reaches. */
const runsOf = (inspection: HarnessInspection, rootId: ConversationId) =>
  inspection.tasks.filter(({ record }) => isRunOf(record, rootId));

/** Whether `submission` is an input of `rootId` still queued, which a stop withdraws. */
const isQueuedInputOf = (
  submission: SubmissionRecord,
  rootId: ConversationId,
) =>
  submission.conversationId === rootId &&
  submission.type === "input" &&
  submission.status === "queued";

/** The inputs of `rootId` still queued. */
const queuedInputsOf = (
  inspection: HarnessInspection,
  rootId: ConversationId,
) =>
  inspection.submissions.filter((submission) =>
    isQueuedInputOf(submission, rootId),
  );

/** Stop `root` through `writer`, and say what the stop's commit decided; see the module comment. */
const decide = async (
  { harness, storage }: ConversationWriter,
  root: Conversation,
): Promise<AbortStatus> => {
  const join = withCancel(context);
  const released = new StopDecided();
  // Queued on the writer's line in this order, nothing awaited between them.
  const before = harness.inspect(context);
  const stopping = root.abort(join.context);
  const after = harness.inspect(context);
  // Each outcome is handled at once, so none is reported unhandled while another is awaited.
  const stopped = stopping.then(
    () => undefined,
    (error: unknown) => (error === released ? undefined : { error }),
  );
  let found: HarnessInspection;
  let left: HarnessInspection;
  try {
    [found, left] = await Promise.all([before, after]);
  } catch (error) {
    join.cancel(released);
    // The stop's own failure explains a failed inspection after it best.
    throw (await stopped)?.error ?? error;
  }
  // Both inspections answered, so the stop's commit has settled: only its wait for idleness can still be pending.
  join.cancel(released);
  const failure = await stopped;
  if (failure !== undefined) {
    throw failure.error;
  }

  const runs = runsOf(found, root.id);
  const stillLive = new Map(
    runsOf(left, root.id).map(({ record }) => [record.id, record]),
  );
  if (
    runs.some(({ record }) => {
      const marked = stillLive.get(record.id);
      return (
        marked !== undefined &&
        (!marked.abortRequested || marked.abortReason !== undefined)
      );
    })
  ) {
    throw new Error("A run the stop reached was left unmarked by its commit.");
  }
  const stillQueued = new Set(
    queuedInputsOf(left, root.id).map(({ id }) => id),
  );
  const withdrawn = queuedInputsOf(found, root.id).filter(
    ({ id }) => !stillQueued.has(id),
  );

  // The decision may rest on memory alone: it stands only if this writer still holds the storage.
  await storage.confirmOwnerToken(context);
  return runs.length > 0 || withdrawn.length > 0
    ? "stop-requested"
    : "already-settled";
};

/** How many queued submissions a cold read scans at a time. */
const queuedPageSize = 64;

/**
 * What one consistent snapshot of the stored conversation says to a stop: nothing to stop (no root), a refusal, or
 * whether a run is live (marked or not, running or interrupted) or an input queued.
 */
const readColdStop = async (
  snapshot: ConversationSnapshot,
  binding: ConversationBinding,
): Promise<"absent" | "forbidden" | "idle" | "work"> => {
  const root = await snapshotRootFor(snapshot, binding);
  if (root === "absent" || root === "forbidden") {
    return root;
  }
  if (
    (await snapshot.liveTasks(root.id)).some((task) => isRunOf(task, root.id))
  ) {
    return "work";
  }
  let cursor: Cursor | undefined;
  do {
    // oxlint-disable-next-line eslint/no-await-in-loop -- One page at a time, until an input is found.
    const page = await snapshot.scanSubmissionsDescending(
      { conversationId: root.id, statuses: ["queued"], types: ["input"] },
      queuedPageSize,
      cursor,
    );
    if (page.items.some((submission) => isQueuedInputOf(submission, root.id))) {
      return "work";
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return "idle";
};

/** `abortConversation`, within its use of the conversation. */
const stopWork = async (
  { pool, schema, conversations }: AbortOptions,
  storageKey: string,
  binding: ConversationBinding,
): Promise<AbortOutcome> => {
  const settled = { kind: "decided", status: "already-settled" } as const;
  /** A closing registry is no answer about the conversation: the stop is retried, never reported settled. */
  const assertOpen = () => {
    if (conversations.sealed) {
      throw new ConversationUnavailable(new ConversationRegistryClosed());
    }
  };
  let writer: ConversationWriter | undefined;
  try {
    assertOpen();
    writer = await conversations.peek(storageKey);
    if (writer === undefined) {
      assertOpen();
      const read = await readPostgresSnapshot(
        { pool, schema, key: storageKey },
        (snapshot) => readColdStop(snapshot, binding),
      );
      if (read.kind === "present" && read.value === "forbidden") {
        return { kind: "forbidden" };
      }
      assertOpen();
      if (read.kind === "absent" || read.value !== "work") {
        return settled;
      }
      writer = await conversations.acquire(storageKey);
    }
    const root = await harnessRootFor(writer.harness, binding, context);
    if (root === "forbidden") {
      return { kind: "forbidden" };
    }
    const status =
      root === "absent"
        ? await writer.storage
            .confirmOwnerToken(context)
            .then(() => "already-settled" as const)
        : await decide(writer, root);
    // Decided through a writer that is still this conversation's, and not closing, or not at all.
    if (!conversations.isAvailable(writer)) {
      throw new ConversationUnavailable(new ConversationWriterUnavailable());
    }
    return { kind: "decided", status };
  } catch (error) {
    if (writer !== undefined && error instanceof PostgresStorageFenced) {
      conversations.retire(writer);
    }
    throw unavailableOr(conversations, error, writer);
  }
};

/**
 * Stop the conversation stored under `storageKey` for `binding`'s actor, or refuse it. Throws `ConversationUnavailable`
 * when the writer or the registry cannot serve now, the registry closing included, and any other failure as it is.
 */
export const abortConversation = (
  options: AbortOptions,
  storageKey: string,
  binding: ConversationBinding,
): Promise<AbortOutcome> =>
  options.conversations.use(storageKey, () =>
    stopWork(options, storageKey, binding),
  );
