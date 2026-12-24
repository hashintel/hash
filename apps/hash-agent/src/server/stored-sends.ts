/**
 * How this server stores a send, and how a stored send reads to the client: the entry kind and request ID a send is
 * admitted under, the canonical send of a shared answer, and a send's receipt. Admission writes these formats and the
 * public conversation reads them back; both import them from here.
 */
import type { SubmissionRecord } from "@earendil-works/pi-durable";

/** The entry kind a send is placed as; its data holds the client delivery key, its user message the text. */
export const userInputEntryKind = "hash-agent.user";

/** The request ID namespace of sends, so a client's key never collides with another request ID domain. */
export const submitRequestId = (clientDeliveryKey: string) =>
  `hash-agent.submit:${clientDeliveryKey}`;

/** How a send settled, once terminal. */
export type SendSettlement = {
  readonly outcome: "completed" | "failed" | "aborted";
  /**
   * When this send's answer settled other sends too, and this send is not the canonical one of them
   * (`canonicalAnswerSubmission`): the canonical send.
   */
  readonly answeredBySubmissionId?: string;
};

/** Where the send stands: placement, and, once terminal, why it settled. */
export type SubmitReceipt = {
  readonly submissionId: string;
  readonly clientDeliveryKey: string;
  readonly status: "queued" | "placed" | "withdrawn";
  readonly settlement?: SendSettlement;
};

/**
 * The canonical send of an answer that settled several: of the `done` submissions sharing one answer entry, the one
 * placed first, by entry ID. This is this server's attribution (DS1), not an owner Pi Durable records: Pi settles every
 * input of a run `done` with the run's answer and names no input as the one answered. Anything that attributes a
 * shared answer to one send, such as the public assistant row, must use this same choice.
 */
export const canonicalAnswerSubmission = (
  sharingAnswer: readonly SubmissionRecord[],
): SubmissionRecord | undefined =>
  sharingAnswer.reduce<SubmissionRecord | undefined>(
    (first, other) =>
      other.status === "done" &&
      other.entry !== undefined &&
      (first?.entry === undefined || other.entry < first.entry)
        ? other
        : first,
    undefined,
  );

/**
 * A stored submission as the client sees it. `sharingAnswer` holds every `done` submission settled with the same
 * answer entry as `record`, itself included; a `done` send that is not their canonical one names it.
 */
export const receiptOf = (
  record: SubmissionRecord,
  sharingAnswer: readonly SubmissionRecord[],
  clientDeliveryKey: string,
): SubmitReceipt => {
  const base = { submissionId: String(record.id), clientDeliveryKey };
  switch (record.status) {
    case "queued":
      return { ...base, status: "queued" };
    case "placed":
      return { ...base, status: "placed" };
    case "done": {
      const canonical = canonicalAnswerSubmission(sharingAnswer);
      return {
        ...base,
        status: "placed",
        settlement:
          canonical === undefined || canonical.id === record.id
            ? { outcome: "completed" }
            : {
                outcome: "completed",
                answeredBySubmissionId: String(canonical.id),
              },
      };
    }
    case "unanswered":
      return {
        ...base,
        // Placement is whether it reached the transcript; the reason is why it settled.
        status: record.entry === undefined ? "withdrawn" : "placed",
        settlement: {
          outcome: record.reason === "aborted" ? "aborted" : "failed",
        },
      };
  }
};
