/**
 * Admission of one send to a conversation the request's actor owns: authorize against the stored binding without
 * claiming the storage, enforce ingress input size (`413` before storage, no cold create) and unsettled send cap (at
 * most 8 placed + queued; a ninth is refused `503 Retry-After`), count a new send against its actor's minute (`429 Retry-After`), store
 * the input under its client delivery key in one commit, and answer from the stored submission. Nothing here waits for
 * the model.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  InboxDoc,
  type JsonObject,
  LiveDoc,
  type ModelRef,
  SessionFailed,
  type SubmissionId,
} from "@earendil-works/pi-durable";

import { brunchSignals, ledgerCommentsMessage } from "@hashintel/brunch-agent";

import { hashAgent } from "../agent/hash-agent.ts";
import {
  submitRequestId,
  userInputEntryKind,
} from "../shared/send-identity.ts";
import { readPostgresSnapshot } from "../storage/postgres/postgres-conversation-reads.ts";
import { PostgresStorageFenced } from "../storage/postgres/postgres-storage.ts";
import {
  type ConversationRegistry,
  ConversationRegistryClosed,
  type ConversationWriter,
  ConversationWriterUnavailable,
} from "./conversation-registry.ts";
import {
  bindingAllows,
  type ConversationBinding,
  harnessRootFor,
  snapshotRootFor,
} from "./hash-entry.ts";
import { ConversationActorDoc } from "./shared/conversation-actor-doc.ts";
import {
  type QueuedInput,
  QueuedInputsDoc,
  queuedInputTerminalRetention,
} from "./shared/queued-inputs-doc.ts";
import { receiptOf, type SubmitReceipt } from "./stored-sends.ts";

import type { ReserveSend, SendReservation } from "./shared/send-budget.ts";
import type { SubmitBody } from "./shared/user-input.ts";
import type { Pool } from "pg";

const context = BACKGROUND_CONTEXT;

/** Maximum unsettled submissions (`placed` + `queued`) allowed per conversation; the 9th is refused 503. */
export const maxUnsettledSends = 8;

type SubmitOutcome =
  | { readonly kind: "stored"; readonly receipt: SubmitReceipt }
  | { readonly kind: "forbidden" }
  /** The send can fit no frame of the conversation, however empty: nothing was stored or claimed for it. */
  | { readonly kind: "too-large" }
  /** The conversation's unsettled sends leave no room for it now; nothing was admitted, and a retry may fit. */
  | { readonly kind: "saturated" }
  /** The actor has made its new sends for this minute; nothing was admitted. */
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds: number };

/** The conversation's writer cannot serve now; a retry may. */
export class ConversationUnavailable extends Error {
  constructor(cause: unknown) {
    super("The conversation is unavailable; retry shortly.", { cause });
    this.name = "ConversationUnavailable";
  }
}

type SendRefusal = Exclude<SubmitOutcome, { kind: "stored" | "forbidden" }>;

/** The admitting commit refuses the send; thrown to discard the commit. */
class SendRefused extends Error {
  readonly refusal: SendRefusal;

  constructor(refusal: SendRefusal) {
    super(`The send was refused: ${refusal.kind}.`);
    this.name = "SendRefused";
    this.refusal = refusal;
  }
}

/** The binding refused inside the admitting commit; thrown to discard it. */
class BindingRefused extends Error {
  constructor() {
    super("The conversation's binding refuses this request.");
    this.name = "BindingRefused";
  }
}

/**
 * `error` as `ConversationUnavailable` when it is a known writer, storage or registry refusal, or `writer` was made
 * unavailable (retired, closing, ended) while in use; otherwise `error` as it is.
 */
export const unavailableOr = (
  conversations: ConversationRegistry,
  error: unknown,
  writer?: ConversationWriter,
) =>
  error instanceof SessionFailed ||
  error instanceof PostgresStorageFenced ||
  error instanceof ConversationRegistryClosed ||
  error instanceof ConversationWriterUnavailable ||
  (writer !== undefined && !conversations.isAvailable(writer))
    ? new ConversationUnavailable(error)
    : error;

export type SubmitOptions = {
  readonly pool: Pool;
  readonly schema: string;
  readonly conversations: ConversationRegistry;
  readonly model: ModelRef;
  /** A new conversation's `maxTurns`: the tool rounds one run takes at most. */
  readonly maxTurns: number;
  /** Counts a new send against its actor's budget, shared by all its conversations. */
  readonly reserveSend: ReserveSend;
};

/** The conversation a send is addressed to, and who asks. */
type AddressedConversation = {
  readonly storageKey: string;
  /** The ID the client names it by, which its storage key hashes. */
  readonly conversationId: string;
  readonly binding: ConversationBinding;
};

/**
 * Admit `body` to the conversation stored under `storageKey` for `binding`'s actor, or refuse it. Throws
 * `ConversationUnavailable` when the writer or the registry cannot serve now, and any other failure as it is.
 */
export const submitToConversation = async (
  { pool, schema, conversations, model, maxTurns, reserveSend }: SubmitOptions,
  { storageKey, conversationId, binding }: AddressedConversation,
  { clientDeliveryKey, input, tooLarge }: SubmitBody,
): Promise<SubmitOutcome> => {
  const requestId = submitRequestId(clientDeliveryKey);

  const current = await conversations.peek(storageKey);
  try {
    if (current !== undefined) {
      if (
        (await harnessRootFor(current.harness, binding, context)) ===
        "forbidden"
      ) {
        return { kind: "forbidden" };
      }
    } else {
      const cold = await readPostgresSnapshot(
        { pool, schema, key: storageKey },
        async (snapshot) => {
          const root = await snapshotRootFor(snapshot, binding);
          if (root === "absent") {
            return tooLarge ? "too-large" : "allowed";
          }
          if (root === "forbidden") {
            return "forbidden";
          }
          return tooLarge &&
            (await snapshot.submissionByRequest(root.id, requestId)) ===
              undefined
            ? "too-large"
            : "allowed";
        },
      );
      const verdict =
        cold.kind === "absent"
          ? tooLarge
            ? "too-large"
            : "allowed"
          : cold.value;
      if (verdict !== "allowed") {
        return { kind: verdict };
      }
    }
  } catch (error) {
    throw unavailableOr(conversations, error, current);
  }

  let writer: ConversationWriter | undefined;
  try {
    writer = await conversations.acquire(storageKey);
    const { harness, storage } = writer;
    const root = await harness.root(context, {
      agent: { model, extensions: [hashAgent], maxTurns },
      // Runs only in the commit that creates the root, one commit at a time: a racing send for another web waits for
      // this commit and then finds the root, so the storage's identity and the document are one send's.
      init: async (tx, rootId) => {
        const actor = await tx.doc(ConversationActorDoc, rootId);
        actor.actorKey = binding.actorKey;
        actor.webId = binding.webId;
        storage.identifyRoot({ conversationId, ...binding });
      },
    });
    let reservation: SendReservation | undefined;
    let admittedId: SubmissionId | undefined;
    const admitting = root.commit(async (tx) => {
      // Absent, this read would create the document; the refusal discards that with the rest of the commit.
      if (
        !bindingAllows(await tx.doc(ConversationActorDoc, root.id), binding)
      ) {
        throw new BindingRefused();
      }
      if ((await tx.submissionByRequest(root.id, requestId)) !== undefined) {
        return;
      }
      if (tooLarge) {
        throw new SendRefused({ kind: "too-large" });
      }
      const live = await tx.doc(LiveDoc, root.id);
      const inboxBefore = await tx.doc(InboxDoc, root.id);
      const queuedInputs = inboxBefore.items.filter(
        (item) => item.mode !== "write",
      ).length;
      if ((live.run?.inputs.length ?? 0) + queuedInputs >= maxUnsettledSends) {
        throw new SendRefused({ kind: "saturated" });
      }
      reservation = reserveSend(binding.actorKey);
      if (!reservation.allowed) {
        const { retryAfterSeconds } = reservation;
        throw new SendRefused({ kind: "rate-limited", retryAfterSeconds });
      }
      // Prune existing queued-input records before `root.admit` performs table writes.
      const hasQueuedDoc =
        (await storage.findDocument(
          {
            kind: QueuedInputsDoc.definition.kind,
            scope: { kind: "conversation", conversationId: root.id },
          },
          "current",
          context,
        )) !== undefined;
      const queuedDoc = hasQueuedDoc
        ? await tx.doc(QueuedInputsDoc, root.id)
        : undefined;
      let pruned: QueuedInput[] | undefined;
      if (queuedDoc !== undefined && queuedDoc.inputs.length > 0) {
        const checks = await Promise.all(
          queuedDoc.inputs.map(async (input) => ({
            input,
            submission: await tx.submission(input.submissionId),
          })),
        );
        const cutoff = checks.some(
          ({ submission }) =>
            submission?.entry === undefined &&
            submission?.status === "unanswered",
        )
          ? await storage.terminalSubmissionCutoff(
              root.id,
              queuedInputTerminalRetention,
              context,
            )
          : undefined;
        pruned = checks
          .filter(
            ({ input, submission }) =>
              submission !== undefined &&
              submission.entry === undefined &&
              (submission.status === "queued" ||
                (submission.status === "unanswered" &&
                  (cutoff === undefined || input.submissionId >= cutoff))),
          )
          .map(({ input }) => input);
      }
      const content =
        input.kind === "text"
          ? input.text
          : `<${brunchSignals.ledgerComments}>\n${ledgerCommentsMessage(input.comments).body}\n</${brunchSignals.ledgerComments}>`;
      const entryData: JsonObject =
        input.kind === "text"
          ? {
              clientDeliveryKey,
              ...(input.context === undefined
                ? {}
                : { context: input.context as unknown as JsonObject }),
            }
          : {
              clientDeliveryKey,
              comments: input.comments as unknown as JsonObject[],
              ...(input.versionLoad === undefined
                ? {}
                : {
                    context: {
                      versionLoad: input.versionLoad,
                    } as unknown as JsonObject,
                  }),
            };
      const id: SubmissionId = await root.admit(tx, {
        type: "input",
        content,
        requestId,
        entry: { kind: userInputEntryKind, data: entryData },
      });
      admittedId = id;
      const inbox = await tx.doc(InboxDoc, root.id);
      const queuedNow = inbox.items.some((item) => item.id === id);
      const queuedRecord: QueuedInput =
        input.kind === "text"
          ? { submissionId: id, clientDeliveryKey, text: input.text }
          : {
              submissionId: id,
              clientDeliveryKey,
              comments: [...input.comments],
            };
      if (queuedDoc !== undefined) {
        const base = pruned ?? queuedDoc.inputs;
        const nextInputs = queuedNow ? [...base, queuedRecord] : base;
        if (queuedNow || nextInputs.length !== queuedDoc.inputs.length) {
          queuedDoc.inputs = [...nextInputs];
        }
      } else if (queuedNow) {
        (await tx.doc(QueuedInputsDoc, root.id)).inputs.push(queuedRecord);
      }
    }, context);
    await admitting.catch((error: unknown) => {
      // A send that may be stored stays counted; what fails after the commit never gives one back.
      if (
        reservation?.allowed === true &&
        (admittedId === undefined ||
          !storage.mayHaveStoredSubmission(admittedId))
      ) {
        reservation.refund();
      }
      throw error;
    });
    const stored = await storage.ownedSubmissionByRequest(
      root.id,
      requestId,
      context,
    );
    if (stored === undefined) {
      throw new Error(
        `The submission of request ${JSON.stringify(requestId)} was not found once committed.`,
      );
    }
    return {
      kind: "stored",
      receipt: receiptOf(
        stored.submission,
        stored.sharingAnswer,
        clientDeliveryKey,
      ),
    };
  } catch (error) {
    if (error instanceof BindingRefused) {
      return { kind: "forbidden" };
    }
    if (error instanceof SendRefused) {
      return error.refusal;
    }
    if (error instanceof PostgresStorageFenced && writer !== undefined) {
      conversations.retire(writer);
    }
    throw unavailableOr(conversations, error, writer);
  }
};
