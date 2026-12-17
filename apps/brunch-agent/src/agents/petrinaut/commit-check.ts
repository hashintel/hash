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

/** History as the check reads it: `turnId` marks a message recorded during a model turn. */
type CheckedHistory = {
  readonly messages: readonly (LedgerHistory["messages"][number] & {
    readonly turnId?: string;
  })[];
};

/**
 * Whether the turn is about to end without a recorded `ledger_commit` call:
 * the latest turn opened with the person's own words, no `ledger_commit` has
 * been recorded in the response it belongs to, and this check has not already
 * spoken in that response. A recorded commit counts whatever its entries,
 * none included; a refused commit recorded nothing, so it does not count. A
 * turn of Ledger comments, or one whose message holds no words of the
 * person's, is not checked.
 *
 * A message that joins a running response is recorded during one of its
 * turns, so it carries a `turnId`, and history places it after the
 * response's single assistant message, which holds every step of the
 * response, including steps that answered the joined message. The response
 * therefore starts at the latest turn opening up to this one that was
 * recorded outside a turn: the delivery that started it. Only the person's
 * message or Ledger comments open a turn, so no other signal or notice
 * recorded outside a turn, this check's own included, is taken for that start.
 */
export const turnNeedsCommitCheck = (history: CheckedHistory): boolean => {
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
  const responseStartId = latestLedgerTurnId({
    messages: history.messages
      .slice(0, openingIndex + 1)
      .filter((message) => message.turnId === undefined),
  });
  const responseStart = history.messages.findIndex(
    (message) => message.id === responseStartId,
  );
  return history.messages
    .slice(responseStart + 1)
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
  body: `This turn recorded nothing from the USER's message: no ${brunchTools.ledgerCommit} was recorded. Commit what the message stated, with endTurn, or end without committing only if it stated nothing to record or your reply asked the one follow-up your instructions allow before committing. Do not repeat your reply.`,
} as const;

/**
 * Before the turn ends, tells Brunch once when it recorded nothing from the
 * person's message, so it can still commit in the same turn.
 *
 * Flue renders the continuation from the signal as the delivery, so the agent
 * lists this signal's type among those that continue the person's turn, and
 * every request after it reads the host context sent with the person's
 * message (the interview allowance, the selection).
 */
export const useCommitCheck = (readHistory: () => Promise<CheckedHistory>) =>
  useAgentFinish(async ({ append }) => {
    if (turnNeedsCommitCheck(await readHistory())) append(commitCheckSignal);
  });
