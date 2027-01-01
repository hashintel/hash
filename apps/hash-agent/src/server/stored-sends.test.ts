import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import { receiptOf } from "./stored-sends.ts";

import type {
  EntryId,
  SubmissionId,
  SubmissionRecord,
} from "@earendil-works/pi-durable";

const done = (id: number, entry: number, answer: number): SubmissionRecord => ({
  id: id as SubmissionId,
  conversationId: ROOT_CONVERSATION_ID,
  type: "input",
  status: "done",
  entry: entry as EntryId,
  answer: answer as EntryId,
});

test("of sends one answer settled, each but the canonical one, placed first by entry ID, names it", () => {
  // Submission 12 was placed first (entry 21), though its ID is the larger: it is the canonical send.
  const canonical = done(12, 21, 30);
  const coalesced = done(11, 22, 30);
  const sharingAnswer = [coalesced, canonical];

  expect(receiptOf(coalesced, sharingAnswer, "k-11")).toEqual({
    submissionId: "11",
    clientDeliveryKey: "k-11",
    status: "placed",
    settlement: { outcome: "completed", answeredBySubmissionId: "12" },
  });
  expect(receiptOf(canonical, sharingAnswer, "k-12")).toEqual({
    submissionId: "12",
    clientDeliveryKey: "k-12",
    status: "placed",
    settlement: { outcome: "completed" },
  });
});

test("an unanswered send is withdrawn unless it reached the transcript, and says why it settled", () => {
  const base = {
    id: 5 as SubmissionId,
    conversationId: ROOT_CONVERSATION_ID,
    type: "input",
  } as const;
  expect(
    receiptOf({ ...base, status: "unanswered", reason: "aborted" }, [], "k"),
  ).toEqual({
    submissionId: "5",
    clientDeliveryKey: "k",
    status: "withdrawn",
    settlement: { outcome: "aborted" },
  });
  expect(
    receiptOf(
      { ...base, status: "unanswered", reason: "failed", entry: 9 as EntryId },
      [],
      "k",
    ),
  ).toEqual({
    submissionId: "5",
    clientDeliveryKey: "k",
    status: "placed",
    settlement: { outcome: "failed" },
  });
});
