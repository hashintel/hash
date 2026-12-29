import * as v from "valibot";

import {
  brunchTools,
  foldCommits,
  ledgerAppendOutputSchema,
  listsChange,
  netChangeCoverage,
  netElementKey,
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
 * counts, which can overlap: an element listed in a receipt and named later
 * counts in both, and one changed again after its listing can also count in
 * `neither`.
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
  /** Not named in the exchange, listed as unexplained in a commit receipt that followed the change: an arc or type element only when the receipt gave its ID or its call. */
  readonly listedInReceipt: number;
  /** Not named in the exchange, listed by an end-of-turn signal: an arc or type element only when the signal gave its ID or its call. */
  readonly listedAtTurnEnd: number;
  /** How many end-of-turn signals fired in the exchange; each needs a newly unexplained element. */
  readonly turnEndSignals: number;
  /** With a change that no reflection names and no later receipt or signal of the exchange lists, such as one made after its last commit. */
  readonly neither: number;
}

export type NetChangeTotals = NetChangeAccount;

const emptyAccount: NetChangeAccount = {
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
};

const commitPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.literal(brunchTools.ledgerCommit),
  toolCallId: v.string(),
  state: v.literal("output-available"),
  output: ledgerAppendOutputSchema,
});

const toolCallPartSchema = v.object({ toolCallId: v.string() });

/** The tag of the end-of-turn signal recorded runs hold; the agents send none. */
const unexplainedChangesSignalTag = "brunch.unexplained-changes";

const textPartSchema = v.object({ type: v.literal("text"), text: v.string() });

const signalBodySchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ unexplainedChanges: unexplainedChangesSchema }),
);

/** The list a recorded end-of-turn signal gave; absent for any other message. */
const signalUnexplainedChanges = (
  message: LedgerHistoryMessage,
): UnexplainedChanges | undefined => {
  if (
    message.role !== "system" ||
    message.signal?.tagName !== unexplainedChangesSignalTag
  )
    return undefined;
  for (const part of message.parts) {
    if (!v.is(textPartSchema, part)) continue;
    const body = v.safeParse(signalBodySchema, part.text);
    if (body.success) return body.output.unexplainedChanges;
  }
  return undefined;
};

/** A list of unexplained changes, where it sits in history, and whether it is a receipt or the end-of-turn signal. */
interface PlacedList {
  readonly submissionId: string;
  readonly position: number;
  readonly from: "receipt" | "signal";
  /** Whether the list holds a change, made once for the list. */
  readonly lists: (change: RecordedNetChange) => boolean;
}

const elementKeyOf = (change: RecordedNetChange): string =>
  change.element === undefined
    ? `call\u0000${change.toolCallId}`
    : netElementKey(change);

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
    const signalList = signalUnexplainedChanges(message);
    if (signalList !== undefined && submission !== undefined)
      lists.push({
        submissionId: submission,
        position,
        from: "signal",
        lists: listsChange(signalList),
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
          lists: listsChange(commit.output.output.unexplainedChanges),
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
          list.lists(change),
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
      turnEndSignals: exchangeLists.filter((list) => list.from === "signal")
        .length,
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
      turnEndSignals: totals.turnEndSignals + account.turnEndSignals,
      neither: totals.neither + account.neither,
    }),
    emptyAccount,
  );
