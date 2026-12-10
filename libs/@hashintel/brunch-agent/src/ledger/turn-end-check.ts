/**
 * The check at the end of a turn: the net changes of the turn that no
 * reflection names and no receipt of the turn has listed, reported to the
 * model once, while it can still record a reason.
 */

import * as v from "valibot";

import { brunchSignals, brunchTools } from "../constants";
import {
  recordedNetChanges,
  type RecordedNetChange,
} from "../petrinaut/recorded-net-changes";
import {
  foldCommits,
  ledgerAppendOutputSchema,
  type LedgerHistory,
} from "./commits";
import {
  historyBeforeCall,
  listsChange,
  turnUnexplainedChanges,
  unexplainedChangesOf,
  type UnexplainedChanges,
} from "./net-change-coverage";
import { turnOpening } from "./turns";

import type { DeliveredMessage } from "@flue/sdk";

const commitPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.literal(brunchTools.ledgerCommit),
  toolCallId: v.string(),
  state: v.literal("output-available"),
  output: ledgerAppendOutputSchema,
});

/** One change by its call and element, so a later change to the same element counts apart. */
const changeIdentity = (change: RecordedNetChange) =>
  change.element === undefined
    ? change.toolCallId
    : `${change.toolCallId}\u0000${change.element.kind}\u0000${change.element.id}`;

/**
 * What the end of the latest turn reports: its changes that no reflection
 * names, less those a receipt of the turn already listed. Absent when none
 * remain, when no turn has opened, or when the turn already holds the report.
 */
export const turnEndUnexplainedChanges = (
  history: LedgerHistory,
): UnexplainedChanges | undefined => {
  const opened = history.messages.findLastIndex(
    (message) => turnOpening(message) !== undefined,
  );
  const opening = history.messages[opened];
  if (opening === undefined) return undefined;
  const turn = history.messages.slice(opened + 1);
  if (
    turn.some(
      (message) =>
        message.role === "system" &&
        message.signal?.tagName === brunchSignals.unexplainedChanges,
    )
  )
    return undefined;
  const unexplained = turnUnexplainedChanges({
    history,
    reflections: foldCommits(history).state.reflections,
    turnId: opening.id,
  });
  if (unexplained.length === 0) return undefined;
  const receipts = turn.flatMap((message) =>
    message.role === "assistant"
      ? message.parts.flatMap((part) => {
          const parsed = v.safeParse(commitPartSchema, part);
          return parsed.success &&
            parsed.output.output.status === "recorded" &&
            parsed.output.output.unexplainedChanges !== undefined
            ? [
                {
                  list: parsed.output.output.unexplainedChanges,
                  // What the receipt could have seen: the changes settled before it.
                  saw: new Set(
                    recordedNetChanges(
                      historyBeforeCall(history, parsed.output.toolCallId),
                    ).map(changeIdentity),
                  ),
                },
              ]
            : [];
        })
      : [],
  );
  const unlisted = unexplained.filter(
    (change) =>
      !receipts.some(
        ({ list, saw }) =>
          saw.has(changeIdentity(change)) && listsChange(list, change),
      ),
  );
  return unlisted.length === 0 ? undefined : unexplainedChangesOf(unlisted);
};

/**
 * The signal the end of the latest turn appends for the model to read in the
 * same turn; absent when the turn has nothing to report.
 */
export const turnEndMessage = (
  history: LedgerHistory,
): Extract<DeliveredMessage, { kind: "signal" }> | undefined => {
  const unexplainedChanges = turnEndUnexplainedChanges(history);
  return unexplainedChanges === undefined
    ? undefined
    : unexplainedChangesMessage(unexplainedChanges);
};

/** The end-of-turn report as the signal the model reads in the same turn. */
export const unexplainedChangesMessage = (
  unexplainedChanges: UnexplainedChanges,
): Extract<DeliveredMessage, { kind: "signal" }> => ({
  kind: "signal",
  type: brunchSignals.unexplainedChanges,
  tagName: brunchSignals.unexplainedChanges,
  body: JSON.stringify({
    note: "Host check at the end of this turn: these net elements were changed in this turn and no reflection names them, so the Ledger lists them as unexplained. This is a report and requires nothing. If a reason for a change is worth recording, record it with ledger_commit; otherwise end the turn without repeating your reply.",
    unexplainedChanges,
  }),
});
