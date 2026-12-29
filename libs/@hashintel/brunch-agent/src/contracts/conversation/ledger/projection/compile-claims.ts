import type { ClaimRecord } from "./records";

/** One reason a claim is stale: what it rests on, and what became of that. */
export interface StaleReason {
  readonly rests: "refines" | "was derived from" | "reconciles";
  readonly on: ClaimRecord;
  readonly problem: string;
  /** The claims `on` now stands under, if it was replaced; none when the problem is that it is stale. */
  readonly see: ReadonlySet<string>;
}

/** An earlier claim that a later one now stands in place of. */
export interface ReplacedClaim {
  readonly record: ClaimRecord;
  readonly by: "superseded" | "reconciled";
}

/** Adds to the list a key holds, starting it if there is none. */
export const add = <Value>(
  lists: Map<string, Value[]>,
  key: string,
  value: Value,
) => {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [value]);
  else list.push(value);
};

/**
 * What the claims' edges come to: which claims are replaced, which conflict,
 * and where each of the others belongs on the map. Every edge names a claim
 * recorded earlier, so no step has to repeat until it settles. Time grows with
 * the claims and edges, plus three costs that can outgrow them in a dense
 * graph: filling the sets of current claims that replaced ones stand under,
 * comparing two of those sets for one edge at a time, and walking back through
 * the edges for each history. A chain shares one set, and so do claims with the
 * same successors; a claim whose several successors stand under different
 * claims needs its own. Claims share a history only when they replace the same
 * claims in the same order.
 */
export const compileClaims = (claims: readonly ClaimRecord[]) => {
  const order = new Map(claims.map(({ address }, index) => [address, index]));
  const orderOf = (address = "") => order.get(address) ?? -1;
  const recordOf = (address: string) => claims[orderOf(address)];

  const retired = new Set(claims.flatMap(({ supersedes }) => supersedes ?? []));
  /** The claims this one stands in place of. It reconciles its accounts only if it is confirmed and neither it nor any of them was superseded. */
  const replacedClaims = (address: string): readonly string[] => {
    const claim: Partial<ClaimRecord> = recordOf(address) ?? {};
    const { supersedes = [], reconciles = [] } = claim;
    return claim.status === "confirmed" &&
      !retired.has(address) &&
      !reconciles.some((account) => retired.has(account))
      ? [...supersedes, ...reconciles]
      : supersedes;
  };

  const replacedBy = new Map<string, string[]>();
  for (const { address } of claims)
    for (const earlier of new Set(replacedClaims(address)))
      add(replacedBy, earlier, address);
  const current = claims.filter(({ address }) => !replacedBy.has(address));

  // Claims with the same successors share one set, and so do successors that
  // all stand under the same claims, so chains and joins copy nothing.
  const under = new Map<string, ReadonlySet<string>>();
  const underAll = new Map<string, ReadonlySet<string>>();
  /** The current claims a claim now stands under: itself while nothing replaces it. */
  const standsUnder = (address: string) =>
    under.get(address) ?? new Set([address]);
  for (const { address } of claims.toReversed()) {
    const successors = replacedBy.get(address);
    if (successors === undefined) continue;
    const key = successors.join(" ");
    let shared = underAll.get(key);
    if (shared === undefined) {
      const sets = new Set(successors.map(standsUnder));
      const [first] = sets;
      shared =
        first !== undefined && sets.size === 1
          ? first
          : new Set([...sets].flatMap((one) => [...one]));
      underAll.set(key, shared);
    }
    under.set(address, shared);
  }

  /** Contradictions between claims that no one claim now stands for. */
  const disputes = claims.flatMap(({ address, contradicts = [] }) => {
    if (retired.has(address)) return [];
    return contradicts
      .filter(
        (target) =>
          !retired.has(target) &&
          standsUnder(target).isDisjointFrom(standsUnder(address)),
      )
      .map((target) => ({ address, target }));
  });
  const joined = new Map<string, string[]>();
  const join = (one: string, other: string) => {
    add(joined, one, other);
    add(joined, other, one);
  };
  for (const { address, target } of disputes) join(address, target);
  // A Map iterates over the keys added on the way, so this climbs each chain once.
  for (const address of joined.keys())
    for (const successor of replacedBy.get(address) ?? [])
      join(address, successor);
  /** Each claim in a conflict, or replaced by one that is, with the earliest current claim in the earliest such conflict. */
  const conflicts = new Map<string, string>();
  for (const { address } of current) {
    if (!joined.has(address)) continue;
    const members = new Set([address]);
    // A Set iterates over what is added to it on the way.
    for (const member of members) {
      if (conflicts.has(member)) continue;
      conflicts.set(member, address);
      for (const other of joined.get(member) ?? []) members.add(other);
      for (const earlier of replacedClaims(member)) members.add(earlier);
    }
  }

  /** Why each stale claim is stale, a reconciled one included. */
  const stale = new Map<string, readonly StaleReason[]>();
  /** What a claim adds to and is shown under: an open question, a proposed reconciliation, or another such claim. */
  const answers = new Map<string, string>();
  /** Each tentative claim proposed to reconcile a conflict, with that conflict. */
  const candidates = new Map<string, string>();
  const standing = new Set<string>();
  /** What is wrong with the claim another rests on, if anything is. A conflict doesn't count when one claim now stands for both. */
  const unsettled = (base: string, address: string, toCurrent: boolean) => {
    if (retired.has(base)) return "was superseded";
    if (toCurrent && replacedBy.has(base)) return "was reconciled";
    if (
      conflicts.has(base) &&
      standsUnder(base).isDisjointFrom(standsUnder(address))
    )
      return "is in a conflict";
    return stale.has(base) ? "is stale" : undefined;
  };
  const unproven = (address: string) => {
    if (replacedBy.has(address)) return undefined;
    const status = recordOf(address)?.status;
    if (status === "open") return "is an open question";
    if (status === "conflicted") return "has conflicting accounts";
    return candidates.has(address)
      ? "only proposes to reconcile a conflict"
      : undefined;
  };
  for (const claim of claims) {
    const { address, status, refines = [], derivedFrom = [] } = claim;
    if (retired.has(address)) continue;
    const isCurrent = !replacedBy.has(address);
    const { reconciles = [] } = claim;
    const reasons: StaleReason[] = [];
    const rest = (
      rests: StaleReason["rests"],
      base: string,
      otherwise?: string,
    ) => {
      const on = recordOf(base);
      const toCurrent = isCurrent && rests !== "reconciles";
      const problem = unsettled(base, address, toCurrent) ?? otherwise;
      if (on === undefined || problem === undefined) return;
      const see = problem === "is stale" ? undefined : under.get(base);
      reasons.push({ rests, on, problem, see: see ?? new Set() });
    };
    for (const base of refines)
      // Superseding the question a claim partly answers leaves the answer standing.
      if (!retired.has(base) || recordOf(base)?.status !== "open")
        rest("refines", base);
    for (const base of derivedFrom)
      rest("was derived from", base, unproven(base));
    const lost = reconciles.filter((account) => retired.has(account));
    // Only a confirmed claim with every account left stands in place of them.
    for (const account of status === "confirmed" && lost.length === 0
      ? reconciles
      : lost)
      rest("reconciles", account);
    if (reasons.length > 0) stale.set(address, reasons);

    if (!isCurrent || conflicts.has(address) || stale.has(address)) continue;
    const earliest = reconciles
      .flatMap((account) => conflicts.get(account) ?? [])
      .reduce((least, one) => Math.min(least, orderOf(one)), Infinity);
    const conflict = claims[earliest]?.address;
    if (status === "tentative" && conflict !== undefined) {
      candidates.set(address, conflict);
      continue;
    }
    if (status === "open" || status === "conflicted") continue;
    const question = refines.find(
      (base) =>
        answers.has(base) ||
        candidates.has(base) ||
        (!retired.has(base) && recordOf(base)?.status === "open"),
    );
    if (question === undefined) standing.add(address);
    else answers.set(address, question);
  }

  /** For a claim that does not stand, the one it is shown beside or beneath: itself, if it heads an open question. */
  const shownWith = (address: string) =>
    answers.get(address) ??
    candidates.get(address) ??
    conflicts.get(address) ??
    address;
  const questions = current.filter(
    ({ address }) => !standing.has(address) && shownWith(address) === address,
  );

  const histories = new Map<string, readonly ReplacedClaim[]>();
  /** What a claim stands in place of, directly or through other claims, oldest first. Claims that replace the same list share one history. */
  const historyOf = (claim: ClaimRecord): readonly ReplacedClaim[] => {
    const replaced = replacedClaims(claim.address);
    const key = replaced.join(" ");
    const known = histories.get(key);
    if (known !== undefined) return known;
    const earlier = new Set(replaced);
    for (const address of earlier)
      for (const next of replacedClaims(address)) earlier.add(next);
    const history = [...earlier]
      .toSorted((one, other) => orderOf(one) - orderOf(other))
      .flatMap((address): ReplacedClaim[] => {
        const record = recordOf(address);
        const by = retired.has(address) ? "superseded" : "reconciled";
        return record ? [{ record, by }] : [];
      });
    histories.set(key, history);
    return history;
  };

  return {
    current,
    replacedClaims,
    isReplaced: (address: string) => replacedBy.has(address),
    standsUnder,
    disputes,
    conflicts,
    stale,
    candidates,
    answers,
    standing,
    shownWith,
    questions,
    historyOf,
  };
};

export type CompiledClaims = ReturnType<typeof compileClaims>;
