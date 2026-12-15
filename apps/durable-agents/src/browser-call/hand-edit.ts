/**
 * A panel's report that the user edited the net by hand, admitted as a
 * stored `brunch.hand-edit` note the model reads (Lu's decision 3).
 *
 * The panel decides what counts: it reports only consequential edits, the
 * ones that move its semantic revision, and the server treats revisions as
 * opaque strings. Each report has its own identity, `<episode>:<seq>`:
 * a retry reuses it, and an edit that recurs after a later view comes under
 * a new episode, so de-duplication is by report, never by revision.
 *
 * The note is a host write with a user `model` message: idle, Pi places it
 * at once and starts no run; busy, it is queued and placed at the next
 * `postTools` or `final` boundary. `visibleNetView` reads it: the latest note
 * after the model's view makes the view stale when it names another revision.
 *
 * Notes no model request has read yet are bounded: a new report is refused
 * while `maxUnreadHandEditReports` are queued or placed after the
 * conversation's last model answer. None is dropped or merged, so the model
 * reads every report admitted; a retry of an admitted report is never
 * refused.
 */
import {
  handEditEntryKind,
  renderHandEditNote,
} from "../net-state/visible-net-view";
import { BrowserBindingDoc } from "./browser-call";

import type { Context } from "@earendil-works/chord/context";
import type {
  ConversationId,
  Cursor,
  Harness,
  SubmissionDraft,
  SubmissionId,
  SubmissionRecord,
  Tx,
} from "@earendil-works/pi-durable";
import type { HandEditReportBody } from "@hashintel/brunch-agent";

/**
 * The longest revision a report may carry: the panel's revisions are opaque
 * strings the model reads, so they get the bound a user's chat text gets.
 */
export const maxHandEditRevisionLength = 100_000;

/** Why `report` is refused before it is admitted, if it is: a revision longer than `maxHandEditRevisionLength`. */
export const handEditRefusal = ({
  revision,
}: Pick<HandEditReportBody, "revision">): string | undefined =>
  revision.length > maxHandEditRevisionLength
    ? `The revision must be at most ${maxHandEditRevisionLength} characters.`
    : undefined;

/** The note entry's `data`. */
export type HandEditData = {
  readonly episode: string;
  readonly reportId: string;
  readonly revision: string;
};

/** A report's identity: its episode and its position in it. */
export const handEditReportId = ({
  episode,
  seq,
}: Pick<HandEditReportBody, "episode" | "seq">): string => `${episode}:${seq}`;

/** The request ID a report's note is written under. */
export const handEditRequestId = (reportId: HandEditData["reportId"]) =>
  `${handEditEntryKind}:${reportId}`;

/**
 * The most reports a conversation holds that no model request has read: a
 * new one beyond them is refused until a turn reads them.
 */
export const maxUnreadHandEditReports = 64;

const requestIdPrefix = handEditRequestId("");

/** The report IDs of `conversationId`'s notes still queued, read on the Session's line. */
const queuedReports = async (
  harness: Harness,
  conversationId: ConversationId,
  context: Context,
): Promise<ReadonlySet<string>> =>
  new Set(
    (await harness.inspect(context)).submissions.flatMap((submission) =>
      submission.type === "write" &&
      submission.status === "queued" &&
      submission.conversationId === conversationId &&
      submission.requestId?.startsWith(requestIdPrefix) === true
        ? [submission.requestId.slice(requestIdPrefix.length)]
        : [],
    ),
  );

/** Entries read per page while counting unread notes. */
const scanPageSize = maxUnreadHandEditReports + 1;

/**
 * How many reports no model request has read, counting no further than
 * `maxUnreadHandEditReports`: those `queued`, and the notes placed after the
 * conversation's last model answer that are not among them.
 */
const unreadReports = async (
  tx: Tx,
  conversationId: ConversationId,
  queued: ReadonlySet<string>,
): Promise<number> => {
  let count = queued.size;
  let cursor: Cursor | undefined;
  while (count < maxUnreadHandEditReports) {
    // eslint-disable-next-line no-await-in-loop -- Each page continues the last one.
    const page = await tx.scanEntries({ conversationId }, scanPageSize, cursor);
    for (const entry of page.items) {
      if (entry.model?.some(({ role }) => role === "assistant")) return count;
      const reportId = (entry.data as Partial<HandEditData> | undefined)
        ?.reportId;
      if (
        entry.kind === handEditEntryKind &&
        (reportId === undefined || !queued.has(reportId))
      ) {
        count += 1;
        if (count >= maxUnreadHandEditReports) return count;
      }
    }
    if (page.next === undefined) return count;
    cursor = page.next;
  }
  return count;
};

/** The note's write, under the report's request ID, so a retried report is admitted once. */
export const handEditWrite = (
  { episode, seq, revision }: HandEditReportBody,
  timestamp: number,
): SubmissionDraft => {
  const reportId = handEditReportId({ episode, seq });
  const data: HandEditData = { episode, reportId, revision };
  return {
    type: "write",
    requestId: handEditRequestId(reportId),
    entry: {
      kind: handEditEntryKind,
      data,
      model: [
        { role: "user", content: renderHandEditNote(revision), timestamp },
      ],
    },
  };
};

export type HandEditOutcome =
  | {
      readonly status: "admitted";
      readonly reportId: string;
      /** The note's submission; a retry of the same report returns the first one. */
      readonly submission: SubmissionId;
      /** `done` once placed, `queued` until the busy conversation's next boundary. */
      readonly placement: SubmissionRecord["status"];
    }
  /** The report's binding is not the conversation's, or the conversation is unbound. */
  | { readonly status: "wrong-binding" }
  /** A new report while `maxUnreadHandEditReports` are unread. */
  | { readonly status: "too-many-unread" }
  | { readonly status: "unknown-conversation" };

/** Each Harness's report admission in flight, so one conversation's reports are counted one at a time. */
const reportAdmissions = new WeakMap<Harness, Promise<unknown>>();

const oneAtATime = <Result>(
  harness: Harness,
  admit: () => Promise<Result>,
): Promise<Result> => {
  const next = (reportAdmissions.get(harness) ?? Promise.resolve()).then(
    admit,
    admit,
  );
  reportAdmissions.set(
    harness,
    next.catch(() => {}),
  );
  return next;
};

/**
 * Admit `report` as a note in `conversationId`, after checking its binding
 * against `BrowserBindingDoc` in the same commit, as a claim checks its call's,
 * and, for a new report, that fewer than `maxUnreadHandEditReports` are
 * unread.
 */
export const reportHandEdit = async (
  harness: Harness,
  conversationId: ConversationId,
  report: HandEditReportBody,
  context: Context,
): Promise<HandEditOutcome> => {
  const conversation = await harness.conversation(conversationId, context);
  if (conversation === undefined) return { status: "unknown-conversation" };
  const write = handEditWrite(report, Date.now());
  const admitted = await oneAtATime(harness, async () => {
    const queued = await queuedReports(harness, conversationId, context);
    return harness.commit(
      async (
        tx,
      ): Promise<
        SubmissionId | Exclude<HandEditOutcome, { status: "admitted" }>
      > => {
        const { binding } = await tx.doc(BrowserBindingDoc, conversationId);
        if (binding === null || binding !== report.binding)
          return { status: "wrong-binding" };
        const retried =
          write.requestId !== undefined &&
          (await tx.submissionByRequest(conversationId, write.requestId)) !==
            undefined;
        if (
          !retried &&
          (await unreadReports(tx, conversationId, queued)) >=
            maxUnreadHandEditReports
        )
          return { status: "too-many-unread" };
        return conversation.submit(tx, write);
      },
      context,
    );
  });
  if (typeof admitted !== "number") return admitted;
  const submission = admitted;
  const placement = await (
    await harness.submission(submission, context)
  )?.status(context);
  if (placement === undefined)
    throw new Error(`Submission ${submission} was not found.`);
  return {
    status: "admitted",
    reportId: handEditReportId(report),
    submission,
    placement: placement.status,
  };
};
