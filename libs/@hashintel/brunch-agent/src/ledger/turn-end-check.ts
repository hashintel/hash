/**
 * The check at the end of a turn: the net changes of the turn that no
 * reflection names and no receipt or earlier report of the turn has listed,
 * reported to the model while it can still record a reason.
 */

import * as v from "valibot";

import { brunchSignals, brunchTools } from "../constants";
import {
  placedNetChanges,
  type RecordedNetChange,
} from "../petrinaut/recorded-net-changes";
import {
  foldCommits,
  ledgerAppendOutputSchema,
  type LedgerHistory,
  type LedgerHistoryMessage,
} from "./commits";
import {
  listsChange,
  turnUnexplainedAmong,
  unexplainedChangesOf,
  unexplainedChangesSchema,
  type UnexplainedChanges,
} from "./net-change-coverage";
import { turnIdsOf, turnOpening } from "./turns";

import type { DeliveredMessage } from "@flue/sdk";

const commitPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.literal(brunchTools.ledgerCommit),
  toolCallId: v.string(),
  state: v.literal("output-available"),
  output: ledgerAppendOutputSchema,
});

const textPartSchema = v.object({ type: v.literal("text"), text: v.string() });

const signalBodySchema = v.object({
  unexplainedChanges: unexplainedChangesSchema,
});

/** The list an end-of-turn signal gave; absent for any other message. */
export const signalUnexplainedChanges = (
  message: LedgerHistoryMessage,
): UnexplainedChanges | undefined => {
  if (
    message.role !== "system" ||
    message.signal?.tagName !== brunchSignals.unexplainedChanges
  )
    return undefined;
  for (const part of message.parts) {
    const text = v.safeParse(textPartSchema, part);
    if (!text.success) continue;
    let body: unknown;
    try {
      body = JSON.parse(text.output.text);
    } catch {
      continue;
    }
    const parsed = v.safeParse(signalBodySchema, body);
    if (parsed.success) return parsed.output.unexplainedChanges;
  }
  return undefined;
};

/** One change by its call and element, so a later change to the same element counts apart. */
const changeIdentity = (change: RecordedNetChange) =>
  change.element === undefined
    ? change.toolCallId
    : `${change.toolCallId}\u0000${change.element.kind}\u0000${change.element.id}`;

/**
 * What the end of the latest turn reports: its changes that no reflection
 * names, less those a receipt or an earlier report of the turn already
 * listed. Absent when none remain or when no turn has opened.
 *
 * A list covers a change when it holds the change's element with its change
 * (for an arc or type element, its ID in the parent's entry) or its call. A
 * receipt also covers only changes whose parts sit before its own, so an
 * element it listed and that changed again after it is reported again; a
 * call that ran beside the commit settles before it too, and its element is
 * covered only if the list holds it. A receipt covers an element it holds for
 * every change placed before it, including one still running when the
 * receipt was computed. A report's position can't tell which changes it saw,
 * because the runtime stores it after the whole response, so an element it
 * listed stays listed for the turn. Each report therefore needs an element no
 * earlier list of the turn holds, and the turn ends once the model stops
 * adding them.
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
  const placed = placedNetChanges(history);
  const unexplained = turnUnexplainedAmong({
    changes: placed.map(({ change }) => change),
    reflections: foldCommits(history).state.reflections,
    turnId: opening.id,
    turns: turnIdsOf(history),
  });
  if (unexplained.length === 0) return undefined;
  const receipts = turn.flatMap((message, offset) => {
    if (message.role !== "assistant") return [];
    const messageIndex = opened + 1 + offset;
    return message.parts.flatMap((part, partIndex) => {
      const parsed = v.safeParse(commitPartSchema, part);
      return parsed.success &&
        parsed.output.output.status === "recorded" &&
        parsed.output.output.unexplainedChanges !== undefined
        ? [
            {
              list: parsed.output.output.unexplainedChanges,
              // What the receipt could have seen: the changes settled before it.
              saw: new Set(
                placed
                  .filter(
                    (change) =>
                      change.messageIndex < messageIndex ||
                      (change.messageIndex === messageIndex &&
                        change.partIndex < partIndex),
                  )
                  .map(({ change }) => changeIdentity(change)),
              ),
            },
          ]
        : [];
    });
  });
  const reported = turn.flatMap((message) => {
    const list = signalUnexplainedChanges(message);
    return list === undefined ? [] : [list];
  });
  const unlisted = unexplained.filter(
    (change) =>
      !reported.some((list) => listsChange(list, change)) &&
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
