import { useAgentFinish } from "@flue/runtime";
import * as v from "valibot";

import {
  brunchTools,
  latestLedgerTurnId,
  type LedgerHistory,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";

/**
 * The signal's type, which doubles as its tag name: Flue's history keeps the
 * tag, so the run packet and this check find the signal by it.
 */
export const commitCheckSignalType = "brunch.commit-check";

const textPartSchema = v.object({ type: v.literal("text"), text: v.string() });

const recordedCommitPartSchema = v.object({
  toolName: v.literal(brunchTools.ledgerCommit),
  state: v.literal("output-available"),
  output: v.object({ status: v.literal("recorded") }),
});

/**
 * Whether the turn is about to end without recording anything from the
 * person's message: the latest turn opened with the person's own words, no
 * `ledger_commit` has been recorded since, and this check has not already
 * spoken in it. A turn of Ledger comments, or one whose message holds no
 * words of the person's, is not checked. A refused commit recorded nothing,
 * so it does not count.
 */
export const turnNeedsCommitCheck = (history: LedgerHistory): boolean => {
  const openingId = latestLedgerTurnId(history);
  const openingIndex = history.messages.findIndex(
    (message) => message.id === openingId,
  );
  const opening = history.messages[openingIndex];
  if (opening?.role !== "user") return false;
  const words = petrinautUserMessageText(
    opening.parts
      .flatMap((part) => (v.is(textPartSchema, part) ? [part.text] : []))
      .join(""),
  );
  if (words.trim() === "") return false;
  return history.messages
    .slice(openingIndex + 1)
    .every(
      (message) =>
        message.signal?.tagName !== commitCheckSignalType &&
        !message.parts.some((part) => v.is(recordedCommitPartSchema, part)),
    );
};

/** What the check tells Brunch when the turn recorded nothing. */
export const commitCheckSignal = {
  kind: "signal",
  type: commitCheckSignalType,
  tagName: commitCheckSignalType,
  body: `This turn recorded nothing from the USER's message: no ${brunchTools.ledgerCommit} was recorded. Commit what the message stated, with endTurn, or end without committing if it stated nothing to record. Do not repeat your reply.`,
} as const;

/**
 * Before the turn ends, tells Brunch once when it recorded nothing from the
 * person's message, so it can still commit in the same turn.
 *
 * Flue renders the continuation from the signal as the delivery, so host
 * context sent with the person's message (the interview allowance, the
 * selection) is absent from any request after the first continuation
 * request, and Flue records an instructions-changed signal for the model.
 */
export const useCommitCheck = (readHistory: () => Promise<LedgerHistory>) =>
  useAgentFinish(async ({ append }) => {
    if (turnNeedsCommitCheck(await readHistory())) append(commitCheckSignal);
  });
