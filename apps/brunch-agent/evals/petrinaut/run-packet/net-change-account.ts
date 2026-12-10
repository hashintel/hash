import * as v from "valibot";

import {
  brunchSignals,
  brunchTools,
  foldCommits,
  ledgerAppendOutputSchema,
  listsChange,
  netChangeCoverage,
  recordedNetChanges,
  turnIdsOf,
  unexplainedChangesSchema,
  type LedgerHistoryMessage,
  type RecordedNetChange,
  type UnexplainedChanges,
} from "@hashintel/brunch-agent";

/** A history message as a run's snapshot stores it, with the submission it belongs to. */
export type RunHistoryMessage = LedgerHistoryMessage & {
  readonly submissionId?: string;
};

export interface RunHistory {
  readonly messages: readonly RunHistoryMessage[];
}

/**
 * What one exchange's net changes came to, element by element: each element
 * counts once however often the exchange changed it. Named elements are
 * named by a reflection of the same exchange; the rest fall to the later
 * counts, which can overlap (an element listed in a receipt and named later
 * counts in both), except `neither`, which counts what nothing accounts for.
 */
export interface NetChangeAccount {
  /** Distinct net elements changed; a change whose elements history can't establish counts once by its call. */
  readonly elementsChanged: number;
  /** Of those, elements only changes that moved no document revision touched, such as an edit to a description alone. */
  readonly withoutRevision: number;
  /** Of those, changes whose elements history can't establish; never named. */
  readonly unestablished: number;
  /** Named by a reflection of the exchange that names the element itself. */
  readonly namedByOwnId: number;
  /** Named by a reflection of the exchange only through a parent: an arc's transition, a type element's type, a component. */
  readonly namedThroughParent: number;
  /** Not named in the exchange, named by a reflection of a later one. */
  readonly namedLater: number;
  /** Not named in the exchange, listed as unexplained in a commit receipt that followed the change. */
  readonly listedInReceipt: number;
  /** Not named in the exchange, listed by an end-of-turn signal. */
  readonly listedAtTurnEnd: number;
  /** Whether an end-of-turn signal fired in the exchange. */
  readonly turnEndSignal: boolean;
  /** Neither named by any reflection nor listed: should be zero. */
  readonly neither: number;
}

export type NetChangeTotals = Omit<NetChangeAccount, "turnEndSignal"> & {
  /** Exchanges in which an end-of-turn signal fired. */
  readonly turnEndSignals: number;
};

const emptyAccount: NetChangeAccount = {
  elementsChanged: 0,
  withoutRevision: 0,
  unestablished: 0,
  namedByOwnId: 0,
  namedThroughParent: 0,
  namedLater: 0,
  listedInReceipt: 0,
  listedAtTurnEnd: 0,
  turnEndSignal: false,
  neither: 0,
};

const commitPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.literal(brunchTools.ledgerCommit),
  toolCallId: v.string(),
  state: v.literal("output-available"),
  output: ledgerAppendOutputSchema,
});

const toolCallPartSchema = v.object({ toolCallId: v.string() });

const textPartSchema = v.object({ type: v.literal("text"), text: v.string() });

const signalBodySchema = v.object({
  unexplainedChanges: unexplainedChangesSchema,
});

const signalListOf = (
  message: RunHistoryMessage,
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

/** A list of unexplained changes, where it sits in history, and whether it is a receipt or the end-of-turn signal. */
interface PlacedList {
  readonly submissionId: string;
  readonly position: number;
  readonly from: "receipt" | "signal";
  readonly list: UnexplainedChanges;
}

const elementKeyOf = (change: RecordedNetChange): string =>
  change.element === undefined
    ? `call\u0000${change.toolCallId}`
    : `${change.element.kind}\u0000${change.element.id}`;

/**
 * Each exchange's account of its net changes, by submission ID, from the
 * run's history alone. A turn belongs to the exchange of the message that
 * opens it; a turn whose opening carries no submission belongs to the
 * exchange of the turn before it.
 */
export const netChangeAccountsOf = (
  history: RunHistory,
): ReadonlyMap<string, NetChangeAccount> => {
  const turns = turnIdsOf(history);
  const opening = new Set(turns);
  const submissionOfTurn = new Map<string, string>();
  const positionOfCall = new Map<string, number>();
  const lists: PlacedList[] = [];
  let submission: string | undefined;
  let position = 0;
  for (const message of history.messages) {
    if (opening.has(message.id)) {
      submission = message.submissionId ?? submission;
      if (submission !== undefined)
        submissionOfTurn.set(message.id, submission);
    }
    const signalList = signalListOf(message);
    if (signalList !== undefined && submission !== undefined)
      lists.push({
        submissionId: submission,
        position,
        from: "signal",
        list: signalList,
      });
    for (const part of message.parts) {
      position += 1;
      const call = v.safeParse(toolCallPartSchema, part);
      if (call.success && !positionOfCall.has(call.output.toolCallId))
        positionOfCall.set(call.output.toolCallId, position);
      const commit = v.safeParse(commitPartSchema, part);
      if (
        commit.success &&
        commit.output.output.status === "recorded" &&
        commit.output.output.unexplainedChanges !== undefined &&
        submission !== undefined
      )
        lists.push({
          submissionId: submission,
          position,
          from: "receipt",
          list: commit.output.output.unexplainedChanges,
        });
    }
    position += 1;
  }

  const { reflections } = foldCommits(history).state;
  const changes = recordedNetChanges(history);
  const submissionOf = (turnId: string | undefined) =>
    turnId === undefined ? undefined : submissionOfTurn.get(turnId);

  const accounts = new Map<string, NetChangeAccount>();
  for (const submissionId of new Set(submissionOfTurn.values())) {
    const inExchange = changes.filter(
      (change) => submissionOf(change.turn?.id) === submissionId,
    );
    const ownReflections = reflections.filter(
      (reflection) => submissionOf(reflection.turn) === submissionId,
    );
    const namedHere = new Set(
      netChangeCoverage({
        changes: inExchange,
        reflections: ownReflections,
        turns,
      }).named,
    );
    // The same rule with no parent to name the element through.
    const originalOf = new Map<RecordedNetChange, RecordedNetChange>(
      inExchange.map((change) => [
        change.element === undefined
          ? change
          : { ...change, parent: undefined },
        change,
      ]),
    );
    const namedOwn = new Set(
      netChangeCoverage({
        changes: [...originalOf.keys()],
        reflections: ownReflections,
        turns,
      }).named.map((change) => originalOf.get(change)),
    );
    const namedAny = new Set(
      netChangeCoverage({ changes: inExchange, reflections, turns }).named,
    );
    const exchangeLists = lists.filter(
      (list) => list.submissionId === submissionId,
    );
    const listedBy = (change: RecordedNetChange, from: PlacedList["from"]) =>
      exchangeLists.some(
        (list) =>
          list.from === from &&
          list.position > (positionOfCall.get(change.toolCallId) ?? Infinity) &&
          listsChange(list.list, change),
      );

    const byElement = new Map<string, RecordedNetChange[]>();
    for (const change of inExchange) {
      const key = elementKeyOf(change);
      byElement.set(key, [...(byElement.get(key) ?? []), change]);
    }
    const counts: {
      -readonly [Key in keyof NetChangeAccount]: NetChangeAccount[Key];
    } = {
      ...emptyAccount,
      turnEndSignal: exchangeLists.some((list) => list.from === "signal"),
    };
    for (const elementChanges of byElement.values()) {
      counts.elementsChanged += 1;
      if (elementChanges.every((change) => change.revision === undefined))
        counts.withoutRevision += 1;
      if (elementChanges.some((change) => change.element === undefined))
        counts.unestablished += 1;
      if (elementChanges.every((change) => namedHere.has(change))) {
        if (elementChanges.every((change) => namedOwn.has(change)))
          counts.namedByOwnId += 1;
        else counts.namedThroughParent += 1;
        continue;
      }
      const unnamedHere = elementChanges.filter(
        (change) => !namedHere.has(change),
      );
      if (unnamedHere.every((change) => namedAny.has(change)))
        counts.namedLater += 1;
      if (unnamedHere.some((change) => listedBy(change, "receipt")))
        counts.listedInReceipt += 1;
      if (unnamedHere.some((change) => listedBy(change, "signal")))
        counts.listedAtTurnEnd += 1;
      if (
        unnamedHere.some(
          (change) =>
            !namedAny.has(change) &&
            !listedBy(change, "receipt") &&
            !listedBy(change, "signal"),
        )
      )
        counts.neither += 1;
    }
    accounts.set(submissionId, counts);
  }
  return accounts;
};

/** The account of an exchange whose submission history holds no turn of: nothing changed. */
export const noNetChanges = emptyAccount;

/** The run's totals over its exchanges' accounts. */
export const netChangeTotalsOf = (
  accounts: readonly NetChangeAccount[],
): NetChangeTotals =>
  accounts.reduce<NetChangeTotals>(
    (totals, account) => ({
      elementsChanged: totals.elementsChanged + account.elementsChanged,
      withoutRevision: totals.withoutRevision + account.withoutRevision,
      unestablished: totals.unestablished + account.unestablished,
      namedByOwnId: totals.namedByOwnId + account.namedByOwnId,
      namedThroughParent:
        totals.namedThroughParent + account.namedThroughParent,
      namedLater: totals.namedLater + account.namedLater,
      listedInReceipt: totals.listedInReceipt + account.listedInReceipt,
      listedAtTurnEnd: totals.listedAtTurnEnd + account.listedAtTurnEnd,
      turnEndSignals: totals.turnEndSignals + (account.turnEndSignal ? 1 : 0),
      neither: totals.neither + account.neither,
    }),
    {
      elementsChanged: 0,
      withoutRevision: 0,
      unestablished: 0,
      namedByOwnId: 0,
      namedThroughParent: 0,
      namedLater: 0,
      listedInReceipt: 0,
      listedAtTurnEnd: 0,
      turnEndSignals: 0,
      neither: 0,
    },
  );
