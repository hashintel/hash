import * as v from "valibot";

import { brunchTools } from "../../constants";
import {
  readRecordedLedgerAppend,
  recordedLedgerAppendSchema,
  type LedgerAppend,
} from "./append";
import { claimEdges, type ClaimEdge } from "./elicitation/claims";
import {
  receiptUnexplainedChanges,
  unexplainedChangesSchema,
} from "./net-change-coverage";
import {
  add,
  compileClaims,
  type CompiledClaims,
} from "./projection/compile-claims";
import { openComments, owedObligations } from "./projection/project-ledger";
import { turnOpening, type TurnOpening } from "./turns";

import type {
  ClaimRecord,
  CommentRecord,
  EntityRecord,
  LedgerState,
  ObligationRecord,
  ReflectionRecord,
  Turn,
} from "./projection/records";
import type { Origin } from "./shared/epistemics";
import type { FlueConversationMessage } from "@flue/sdk";

/** A Flue conversation message as the fold reads it: parts stay `unknown` because the fold parses them. */
export type LedgerHistoryMessage = Pick<
  FlueConversationMessage,
  "id" | "role"
> &
  Partial<Pick<FlueConversationMessage, "purpose" | "signal">> & {
    readonly parts: readonly unknown[];
  };

export interface LedgerHistory {
  readonly messages: readonly LedgerHistoryMessage[];
}

const toolPartSchema = v.object({
  type: v.literal("dynamic-tool"),
  toolName: v.string(),
  toolCallId: v.string(),
  state: v.string(),
  input: v.optional(v.unknown()),
  output: v.optional(v.unknown()),
});

type ToolPart = v.InferOutput<typeof toolPartSchema>;

interface LedgerCall {
  readonly part: ToolPart;
  /**
   * Whether an earlier `ledger_commit` in the same response has not settled.
   * A response's steps run in order, so only a sibling in the same proposal
   * can still be running.
   */
  readonly followsUnsettledCall: boolean;
  /** The user message the call followed, which anchors its records' turn. */
  readonly turn?: Turn;
}

const isSettled = (part: ToolPart) => part.state.startsWith("output-");

/** The message that opened the latest turn; absent while no turn has opened. */
export const latestLedgerTurnId = (
  history: LedgerHistory,
): string | undefined =>
  history.messages.findLast((message) => turnOpening(message) !== undefined)
    ?.id;

/** The history before its latest turn opened; absent while no turn has opened. */
export const historyBeforeLatestTurn = (
  history: LedgerHistory,
): LedgerHistory | undefined => {
  const opened = history.messages.findLastIndex(
    (message) => turnOpening(message) !== undefined,
  );
  return opened === -1
    ? undefined
    : { messages: history.messages.slice(0, opened) };
};

type LedgerEvent =
  | ({ readonly kind: "comments" } & TurnOpening)
  | ({ readonly kind: "call" } & LedgerCall);

/** Comment turns and `ledger_commit` calls in canonical order, whatever the calls' state. */
const ledgerEvents = (history: LedgerHistory): LedgerEvent[] => {
  let turn: Turn | undefined;
  return history.messages.flatMap((message): LedgerEvent[] => {
    const opening = turnOpening(message);
    if (opening !== undefined) {
      turn = opening.turn;
      return opening.comments.length > 0
        ? [{ kind: "comments", ...opening }]
        : [];
    }
    if (message.role !== "assistant") return [];
    let followsUnsettledCall = false;
    return message.parts.flatMap((candidate): LedgerEvent[] => {
      const parsed = v.safeParse(toolPartSchema, candidate);
      if (
        !parsed.success ||
        parsed.output.toolName !== brunchTools.ledgerCommit
      )
        return [];
      const part = parsed.output;
      const call = { kind: "call", part, followsUnsettledCall, turn } as const;
      followsUnsettledCall ||= !isSettled(part);
      return [call];
    });
  });
};

const ledgerCalls = (history: LedgerHistory): LedgerCall[] =>
  ledgerEvents(history).flatMap((event) =>
    event.kind === "call" ? [event] : [],
  );

export const ledgerAppendRefusalCodes = [
  "unknown-address",
  "concurrent-commit",
  "claim-without-entity",
  "ambiguous-comment",
  "repeated-claim",
] as const;

const ledgerAppendRecordedOutputSchema = v.object({
  status: v.literal("recorded"),
  commitId: v.string(),
  revision: v.number(),
  /** System-assigned record IDs, aligned with the submitted entries queue. */
  ids: v.array(v.string()),
  /** USER turns of their own words so far, through the turn this commit follows; comment turns are not counted. */
  exchanges: v.optional(v.number()),
  /** The items the map lists under Open questions after this commit. */
  openQuestions: v.optional(v.number()),
  /** Obligations no reflection has discharged yet; absent when none are owed. */
  owed: v.optional(v.array(v.object({ id: v.string(), text: v.string() }))),
  /** Net elements this turn changed that no reflection names; absent when there are none. */
  unexplainedChanges: v.optional(unexplainedChangesSchema),
  /** The USER's comments no entry has resolved yet; absent when none are open. */
  openComments: v.optional(
    v.array(v.object({ id: v.string(), text: v.string() })),
  ),
  /** Consequences of this commit the model should weigh; absent when there are none. */
  notes: v.optional(v.array(v.string())),
});

/** What the fold reads from a recorded receipt, whatever else it holds. */
const foldedReceiptSchema = v.pick(ledgerAppendRecordedOutputSchema, [
  "status",
  "commitId",
  "ids",
]);

export const ledgerAppendOutputSchema = v.variant("status", [
  ledgerAppendRecordedOutputSchema,
  v.object({
    status: v.literal("refused"),
    /** Hosts mark a result with `applied: false` as having written nothing. */
    applied: v.literal(false),
    code: v.picklist(ledgerAppendRefusalCodes),
    message: v.string(),
    revision: v.number(),
  }),
]);

export type LedgerAppendOutput = v.InferOutput<typeof ledgerAppendOutputSchema>;

/** A `ledger_commit` result that recorded nothing and says why. */
export const isRefusedLedgerCommit = (
  output: unknown,
): output is Extract<LedgerAppendOutput, { status: "refused" }> => {
  const parsed = v.safeParse(ledgerAppendOutputSchema, output);
  return parsed.success && parsed.output.status === "refused";
};

export interface AcceptedCommit {
  readonly commitId: string;
  readonly revision: number;
  readonly afterMessageId?: string;
  readonly ids: readonly string[];
}

/** The Ledger as one fold builds it, changed in place by each accepted commit; records by address, in the order they were created. */
interface WorkingLedger {
  readonly turns: Map<string, Turn>;
  readonly entities: Map<string, EntityRecord>;
  readonly claims: Map<string, ClaimRecord>;
  readonly reflections: ReflectionRecord[];
  readonly obligations: Map<string, ObligationRecord>;
  readonly comments: CommentRecord[];
  /** By the ID they were sent under, which several can share: the comments not resolved yet. */
  readonly unresolved: Map<string, CommentRecord[]>;
  /** The highest address issued or reserved per record type, by its letter. */
  readonly counters: Map<string, number>;
}

const emptyLedger = (): WorkingLedger => ({
  turns: new Map(),
  entities: new Map(),
  claims: new Map(),
  reflections: [],
  obligations: new Map(),
  comments: [],
  unresolved: new Map(),
  counters: new Map(["e", "c", "r", "o"].map((letter) => [letter, 0])),
});

const stateOf = (ledger: WorkingLedger): LedgerState => ({
  title: "Ledger",
  turns: [...ledger.turns.values()],
  entities: [...ledger.entities.values()],
  claims: [...ledger.claims.values()],
  reflections: ledger.reflections,
  obligations: [...ledger.obligations.values()],
  comments: ledger.comments,
});

/**
 * Count the addresses a commit issued or, if it was rejected, occupied, so
 * later commits keep the IDs they were issued and no ID is issued twice. Only
 * an address that continues its type's sequence counts, so no receipt reserves
 * past what an honest commit could have issued.
 */
const countAddresses = (
  counters: Map<string, number>,
  ids: readonly string[],
) => {
  for (const id of ids) {
    const highest = counters.get(id.charAt(0));
    if (highest !== undefined && id.slice(1) === String(highest + 1))
      counters.set(id.charAt(0), highest + 1);
  }
};

/** The new claim that names an earlier claim twice, by ID or `$index`, if one does. */
const repeatedClaim = (claims: readonly ClaimRecord[]): string | undefined => {
  for (const claim of claims) {
    const named = claimEdges.flatMap((edge) => claim[edge] ?? []);
    if (new Set(named).size === named.length) continue;
    const repeated = named.find((target, at) => named.indexOf(target) !== at);
    return `Claim ${claim.address} names ${repeated} more than once; name each earlier claim once, under the one of ${claimEdges.join(", ")} that fits.`;
  }
  return undefined;
};

/** Why a new claim that names no entity is refused, if one is: only an open claim may name none. */
const claimWithoutEntity = (
  entries: LedgerAppend["entries"],
): string | undefined => {
  for (const [index, [route, payload]] of entries.entries())
    if (
      route === "claim/create" &&
      payload.entities.length === 0 &&
      payload.status !== "open"
    )
      return `Claim $${index} is ${payload.status} but names no entity; only an open claim may name none. Reference the entities it is about, or record an unresolved gap as an open claim.`;
  return undefined;
};

/** What a commit would add to the Ledger; records by address. */
interface DerivedBatch {
  readonly ids: string[];
  /** New entities, and the updated form of earlier ones. */
  readonly entities: Map<string, EntityRecord>;
  readonly claims: Map<string, ClaimRecord>;
  readonly reflections: ReflectionRecord[];
  readonly obligations: Map<string, ObligationRecord>;
  /** By comment ID: the address of the first entry that resolves it. */
  readonly resolvers: Map<string, string>;
}

type Derivation =
  | DerivedBatch
  | { readonly refusal: { code: "unknown-address"; message: string } };

/**
 * Assign queue-aligned addresses and resolve every reference against the
 * Ledger before this batch plus the batch's own records, changing nothing.
 * Addresses are deterministic from the Ledger's counters, so re-deriving an
 * interrupted commit yields the same IDs.
 */
const deriveBatch = (
  ledger: WorkingLedger,
  entries: LedgerAppend["entries"],
  turn = "",
): Derivation => {
  const counters = new Map(ledger.counters);
  const created = new Set<string>();
  const addressed = entries.map((entry) => {
    const [route] = entry;
    if (route.startsWith("entity/update/"))
      return { entry, address: route.slice("entity/update/".length) };
    const letter = route.charAt(0);
    const next = (counters.get(letter) ?? 0) + 1;
    counters.set(letter, next);
    created.add(`${letter}${next}`);
    return { entry, address: `${letter}${next}` };
  });

  const entityKnown = (address: string) =>
    ledger.entities.has(address) || created.has(address);
  const claimKnown = (address: string) =>
    ledger.claims.has(address) || created.has(address);
  const obligationKnown = (address: string) =>
    ledger.obligations.has(address) || created.has(address);
  const resolveReference = (reference: string) =>
    reference.startsWith("$")
      ? (addressed[Number(reference.slice(1))]?.address ?? reference)
      : reference;

  const refusal = (message: string): Derivation => ({
    refusal: { code: "unknown-address", message },
  });

  const batch: DerivedBatch = {
    ids: addressed.map(({ address }) => address),
    entities: new Map(),
    claims: new Map(),
    reflections: [],
    obligations: new Map(),
    resolvers: new Map(),
  };
  for (const { entry, address } of addressed)
    for (const id of entry[1].resolves ?? []) {
      if (!ledger.unresolved.has(id)) return refusal(`Unknown comment ${id}.`);
      if (!batch.resolvers.has(id)) batch.resolvers.set(id, address);
    }

  for (const { entry, address } of addressed) {
    const [route, payload] = entry;
    if (route === "claim/create") {
      const entities = payload.entities.map(resolveReference);
      for (const reference of entities)
        if (!entityKnown(reference))
          return refusal(`Unknown entity ${reference}.`);
      const edges: Partial<Record<ClaimEdge, string[]>> = {};
      for (const edge of claimEdges) {
        const targets = (payload[edge] ?? []).map(resolveReference);
        for (const reference of targets) {
          if (!claimKnown(reference))
            return refusal(
              `Claim ${address} cannot name ${reference} in ${edge}; there is no claim ${reference}.`,
            );
          if (!ledger.claims.has(reference) && !batch.claims.has(reference))
            return refusal(
              `Claim ${address} cannot name ${reference} in ${edge}; ${edge} names an earlier claim.`,
            );
        }
        if (targets.length > 0) edges[edge] = targets;
      }
      batch.claims.set(address, {
        address,
        text: payload.text,
        entities,
        origin: payload.origin,
        status: payload.status,
        ...edges,
        turn,
      });
    } else if (route === "reflection/create") {
      const claims = (payload.claims ?? []).map(resolveReference);
      for (const reference of claims)
        if (!claimKnown(reference))
          return refusal(`Unknown claim ${reference}.`);
      const entities = (payload.entities ?? []).map(resolveReference);
      for (const reference of entities)
        if (!entityKnown(reference))
          return refusal(`Unknown entity ${reference}.`);
      const discharges = (payload.discharges ?? []).map(resolveReference);
      for (const reference of discharges)
        if (!obligationKnown(reference))
          return refusal(`Unknown obligation ${reference}.`);
      batch.reflections.push({
        address,
        text: payload.text,
        ...(payload.netElements === undefined
          ? {}
          : { netElements: payload.netElements }),
        ...(claims.length > 0 ? { claims } : {}),
        ...(entities.length > 0 ? { entities } : {}),
        ...(discharges.length > 0 ? { discharges } : {}),
        turn,
      });
    } else if (route === "obligation/create") {
      const claims = (payload.claims ?? []).map(resolveReference);
      for (const reference of claims)
        if (!claimKnown(reference))
          return refusal(`Unknown claim ${reference}.`);
      const entities = (payload.entities ?? []).map(resolveReference);
      for (const reference of entities)
        if (!entityKnown(reference))
          return refusal(`Unknown entity ${reference}.`);
      batch.obligations.set(address, {
        address,
        text: payload.text,
        ...(claims.length > 0 ? { claims } : {}),
        ...(entities.length > 0 ? { entities } : {}),
        turn,
      });
    } else if (route === "entity/create") {
      const { resolves: _resolves, ...fields } = payload;
      batch.entities.set(address, { address, ...fields, turn });
    } else {
      const prior = created.has(address)
        ? undefined
        : (batch.entities.get(address) ?? ledger.entities.get(address));
      if (!prior)
        return refusal(
          `Unknown entity ${address}; entity/update addresses an existing record.`,
        );
      // The entity keeps the turn it was created in; the log keeps the update's.
      const { resolves: _resolves, external, ...changes } = payload;
      const { external: wasExternal, ...kept } = prior;
      batch.entities.set(address, {
        ...kept,
        ...changes,
        ...((external ?? wasExternal) ? { external: true } : {}),
      });
    }
  }

  return batch;
};

/** Add an accepted batch to the Ledger. */
const applyBatch = (
  ledger: WorkingLedger,
  batch: DerivedBatch,
  turn: Turn | undefined,
) => {
  if (turn !== undefined && !ledger.turns.has(turn.id))
    ledger.turns.set(turn.id, turn);
  // An address set again keeps its place, so an updated entity stays where it was.
  for (const [address, record] of batch.entities)
    ledger.entities.set(address, record);
  for (const [address, record] of batch.claims)
    ledger.claims.set(address, record);
  for (const record of batch.reflections) ledger.reflections.push(record);
  for (const [address, record] of batch.obligations)
    ledger.obligations.set(address, record);
  for (const [id, resolvedBy] of batch.resolvers) {
    for (const comment of ledger.unresolved.get(id) ?? [])
      comment.resolvedBy = resolvedBy;
    ledger.unresolved.set(id, []);
  }
  countAddresses(ledger.counters, batch.ids);
};

export interface FoldedLedger {
  readonly state: LedgerState;
  readonly commits: readonly AcceptedCommit[];
  readonly revision: number;
  /** Calls whose receipt says recorded but which the fold rejects, in order. */
  readonly rejected: readonly string[];
}

const foldLedger = (history: LedgerHistory, before?: string) => {
  const ledger = emptyLedger();
  const commits: AcceptedCommit[] = [];
  const rejected: string[] = [];
  for (const event of ledgerEvents(history)) {
    if (event.kind === "comments") {
      for (const sent of event.comments) {
        const comment = { ...sent, turn: event.turn.id };
        ledger.comments.push(comment);
        add(ledger.unresolved, sent.id, comment);
      }
      continue;
    }
    const call = event;
    if (call.part.toolCallId === before) break;
    if (call.part.state !== "output-available") continue;
    const output = v.safeParse(foldedReceiptSchema, call.part.output);
    if (!output.success) continue;
    const recorded = output.output;
    if (recorded.commitId !== call.part.toolCallId) continue;
    const input = v.safeParse(
      recordedLedgerAppendSchema,
      readRecordedLedgerAppend(call.part.input),
    );
    const derived = input.success
      ? deriveBatch(ledger, input.output.entries, call.turn?.id)
      : undefined;
    const derivedIds =
      derived === undefined || "refusal" in derived ? undefined : derived.ids;
    const agrees =
      derivedIds !== undefined &&
      recorded.ids.length === derivedIds.length &&
      derivedIds.every((id, index) => recorded.ids[index] === id);
    if (!agrees || derived === undefined || "refusal" in derived) {
      rejected.push(call.part.toolCallId);
      countAddresses(ledger.counters, [...(derivedIds ?? []), ...recorded.ids]);
      continue;
    }
    commits.push({
      commitId: call.part.toolCallId,
      revision: commits.length + 1,
      ...(call.turn === undefined ? {} : { afterMessageId: call.turn.id }),
      ids: derived.ids,
    });
    applyBatch(ledger, derived, call.turn);
  }
  return { ledger, commits, revision: commits.length, rejected };
};

/**
 * Fold accepted commits in canonical order. A call counts only when its
 * recorded input and successful output agree on the call identity and on the
 * IDs the input yields after the commits before it. Pending, refused, failed
 * and malformed calls contribute nothing. A call whose receipt says recorded
 * but which the fold rejects adds no records, but keeps the IDs it occupied
 * reserved, so later commits still fold and no ID is issued twice. `before`
 * stops at the named call without including it.
 */
export const foldCommits = (
  history: LedgerHistory,
  before?: string,
): FoldedLedger => {
  const { ledger, ...folded } = foldLedger(history, before);
  return { state: stateOf(ledger), ...folded };
};

/** The receipt's note when its list of unexplained changes could not be derived. */
export const uncheckedChangesNote =
  "This turn's net changes could not be checked for ones no reflection names.";

/** Record one batch, or refuse it; deterministic over the same history. */
export const prepareAppend = (call: {
  readonly history: LedgerHistory;
  readonly toolCallId: string;
  readonly entries: LedgerAppend["entries"];
  /** Told why a recorded commit's list of unexplained changes is missing. */
  readonly reportUnexplainedChangesFailure?: (error: unknown) => void;
}): LedgerAppendOutput => {
  const own = ledgerCalls(call.history).find(
    (candidate) => candidate.part.toolCallId === call.toolCallId,
  );
  if (own === undefined)
    throw new Error(
      `Conversation history does not contain ledger_commit ${call.toolCallId}.`,
    );
  const { ledger, revision } = foldLedger(call.history, call.toolCallId);
  if (own.followsUnsettledCall)
    return {
      status: "refused",
      applied: false,
      code: "concurrent-commit",
      message:
        "An earlier ledger_commit in this response has not settled; wait for its result.",
      revision,
    };
  const unshownClaim = claimWithoutEntity(call.entries);
  if (unshownClaim !== undefined)
    return {
      status: "refused",
      applied: false,
      code: "claim-without-entity",
      message: unshownClaim,
      revision,
    };
  // Refuse ambiguous references in new proposals without invalidating commits
  // already recorded by an older browser that issued colliding numeric IDs.
  const commentCounts = new Map<string, number>();
  for (const { id } of ledger.comments)
    commentCounts.set(id, (commentCounts.get(id) ?? 0) + 1);
  for (const [, entry] of call.entries)
    for (const id of entry.resolves ?? [])
      if ((commentCounts.get(id) ?? 0) > 1)
        return {
          status: "refused",
          applied: false,
          code: "ambiguous-comment",
          message: `Comment ${id} identifies more than one correction and cannot be resolved unambiguously. Ask the USER to resend those corrections as new comments.`,
          revision,
        };
  const derived = deriveBatch(ledger, call.entries, own.turn?.id);
  if ("refusal" in derived)
    return {
      status: "refused",
      applied: false,
      code: derived.refusal.code,
      message: derived.refusal.message,
      revision,
    };
  const repeated = repeatedClaim([...derived.claims.values()]);
  if (repeated !== undefined)
    return {
      status: "refused",
      applied: false,
      code: "repeated-claim",
      message: repeated,
      revision,
    };
  const earlierClaims = [...ledger.claims.values()];
  applyBatch(ledger, derived, own.turn);
  const state = stateOf(ledger);
  const owed = owedObligations(state).map(({ address, text }) => ({
    id: address,
    text,
  }));
  const compiled = compileClaims(state.claims);
  const notes = [
    ...accountDisplacements(state, derived.ids),
    ...unsettledClaims(earlierClaims, compiled),
  ];
  let unexplainedChanges: ReturnType<typeof receiptUnexplainedChanges> = [];
  try {
    unexplainedChanges = receiptUnexplainedChanges({
      history: call.history,
      toolCallId: call.toolCallId,
      reflections: state.reflections,
      turnId: own.turn?.id,
    });
  } catch (error) {
    // The list is a report that requires nothing: a history it cannot be
    // derived from never changes, so failing the commit would fail every
    // later one and leave the Ledger unwritable.
    call.reportUnexplainedChangesFailure?.(error);
    notes.push(uncheckedChangesNote);
  }
  const stillOpen = openComments(state).map(({ id, text }) => ({
    id,
    text,
  }));
  return {
    status: "recorded",
    commitId: call.toolCallId,
    revision: revision + 1,
    ids: derived.ids,
    exchanges: exchangesThrough(call.history, own.turn?.id),
    openQuestions: compiled.questions.length,
    ...(owed.length > 0 ? { owed } : {}),
    ...(unexplainedChanges.length > 0 ? { unexplainedChanges } : {}),
    ...(stillOpen.length > 0 ? { openComments: stillOpen } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };
};

const exchangesThrough = (
  history: LedgerHistory,
  messageId: string | undefined,
): number => {
  if (messageId === undefined) return 0;
  const end = history.messages.findIndex(({ id }) => id === messageId);
  // Comment turns sit outside the interview, as the website's allowance
  // count treats them, so only the user's own words are exchanges.
  return history.messages
    .slice(0, end + 1)
    .filter((message) => turnOpening(message)?.comments.length === 0).length;
};

/** What this commit unsettled among earlier claims: those it made stale, and those in conflict because a contradiction is no longer reconciled. */
const unsettledClaims = (
  earlier: readonly ClaimRecord[],
  after: CompiledClaims,
): string[] => {
  const before = compileClaims(earlier);
  const stale = earlier.flatMap(({ address }) =>
    before.stale.has(address)
      ? []
      : (after.stale.get(address) ?? []).map(
          ({ rests, on, problem, see }) =>
            `${address} is now stale: it ${rests} ${on.address}, which ${problem}${see.size > 0 ? `; see ${[...see].join(", ")}` : ""}.`,
        ),
  );
  const known = new Set(earlier.map(({ address }) => address));
  const live = new Set(
    before.disputes.map(({ address, target }) => `${address} ${target}`),
  );
  const reopened = after.disputes.flatMap(({ address, target }) =>
    known.has(address) && !live.has(`${address} ${target}`)
      ? [
          `${[target, address].flatMap((side) => [...after.standsUnder(side)]).join(" and ")} are now in conflict: ${address}'s contradiction of ${target} is no longer reconciled.`,
        ]
      : [],
  );
  return [...stale, ...reopened];
};

const accountOrigins: ReadonlySet<Origin> = new Set(["stated", "evidenced"]);

/** A claim of the agent's own superseding the account, whose claim is then not on the current map. */
const accountDisplacements = (
  state: LedgerState,
  createdIds: readonly string[],
): string[] => {
  const byAddress = new Map(
    state.claims.map((claim) => [claim.address, claim]),
  );
  return createdIds.flatMap((address) => {
    const claim = byAddress.get(address);
    if (claim === undefined || accountOrigins.has(claim.origin)) return [];
    return (claim.supersedes ?? []).flatMap((target) => {
      const earlier = byAddress.get(target);
      return earlier !== undefined && accountOrigins.has(earlier.origin)
        ? [
            `${address} (${claim.origin}) supersedes ${target} (${earlier.origin}), so the account's claim is not on the current map. Supersede it only for a correction the USER made; if both hold, record them as separate claims, each with its selecting condition.`,
          ]
        : [];
    });
  });
};
