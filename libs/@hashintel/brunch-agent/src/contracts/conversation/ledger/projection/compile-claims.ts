import type { ClaimRecord } from "./records";

/** One reason a claim is stale: what it rests on, and what became of that. */
export interface StaleReason {
  readonly rests: "refines" | "was derived from" | "reconciles";
  readonly on: ClaimRecord;
  readonly problem: string;
  /** The claims `on` now stands under, when it was replaced. */
  readonly see: readonly string[];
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
 * recorded earlier, so each step is one pass over the claims.
 */
export const compileClaims = (claims: readonly ClaimRecord[]) => {
  const order = new Map(claims.map(({ address }, index) => [address, index]));
  const orderOf = (address = "") => order.get(address) ?? -1;
  const recordOf = (address: string) => claims[orderOf(address)];

  const retired = new Set(claims.flatMap(({ supersedes }) => supersedes ?? []));
  /** The claims this one stands in place of. It reconciles its accounts only if it is confirmed and neither it nor any of them was superseded. */
  const replacedClaims = (claim: ClaimRecord): readonly string[] => {
    const { supersedes = [], reconciles = [] } = claim;
    return claim.status === "confirmed" &&
      !retired.has(claim.address) &&
      !reconciles.some((account) => retired.has(account))
      ? [...supersedes, ...reconciles]
      : supersedes;
  };

  const replacedBy = new Map<string, string[]>();
  for (const claim of claims)
    for (const earlier of new Set(replacedClaims(claim)))
      add(replacedBy, earlier, claim.address);
  const current = claims.filter(({ address }) => !replacedBy.has(address));

  // Claims under one successor share its list, so a long chain copies nothing.
  const under = new Map<string, readonly string[]>();
  /** The current claims a claim now stands under: itself while nothing replaces it. */
  const standsUnder = (address: string) => under.get(address) ?? [address];
  for (const { address } of claims.toReversed()) {
    const [first, ...others] = replacedBy.get(address) ?? [];
    if (first !== undefined)
      under.set(
        address,
        others.length === 0
          ? standsUnder(first)
          : [...new Set([first, ...others].flatMap(standsUnder))],
      );
  }

  /** Contradictions between claims that no one claim now stands for. */
  const disputes = claims.flatMap(({ address, contradicts = [] }) => {
    if (retired.has(address)) return [];
    const accounts = new Set(standsUnder(address));
    return contradicts
      .filter(
        (target) =>
          !retired.has(target) &&
          !standsUnder(target).some((other) => accounts.has(other)),
      )
      .map((target) => ({ address, target }));
  });
  const joined = new Map<string, string[]>();
  for (const { address, target } of disputes) {
    const [first = address, ...others] = [address, target].flatMap(standsUnder);
    for (const other of others) {
      add(joined, first, other);
      add(joined, other, first);
    }
  }
  /** Each claim in a conflict, with the earliest claim in it, which stands for the conflict. */
  const conflicts = new Map<string, string>();
  for (const { address } of current) {
    if (!joined.has(address) || conflicts.has(address)) continue;
    const members = new Set([address]);
    // A Set iterates over what is added to it on the way.
    for (const member of members)
      for (const other of joined.get(member) ?? []) members.add(other);
    for (const member of members) conflicts.set(member, address);
  }

  const stale = new Map<string, readonly StaleReason[]>();
  /** The question a partial answer is shown under, or the answer it adds to. */
  const answers = new Map<string, string>();
  /** Each tentative claim proposed to reconcile a conflict, with that conflict. */
  const candidates = new Map<string, string>();
  const standing = new Set<string>();
  /** What is wrong with a claim another rests on, if anything is. */
  const unsettled = (address: string) => {
    if (retired.has(address)) return "was superseded";
    if (replacedBy.has(address)) return "was reconciled";
    if (conflicts.has(address)) return "is in a conflict";
    return stale.has(address) ? "is stale" : undefined;
  };
  const unproven = (address: string) => {
    const status = recordOf(address)?.status;
    if (status === "open") return "is an open question";
    if (status === "conflicted") return "has conflicting accounts";
    return candidates.has(address)
      ? "only proposes to reconcile a conflict"
      : undefined;
  };
  for (const claim of current) {
    const { address, status, refines = [], derivedFrom = [] } = claim;
    const { reconciles = [] } = claim;
    const reasons: StaleReason[] = [];
    const rest = (
      rests: StaleReason["rests"],
      base: string,
      problem: string | undefined,
    ) => {
      const on = recordOf(base);
      if (on !== undefined && problem !== undefined)
        reasons.push({ rests, on, problem, see: under.get(base) ?? [] });
    };
    for (const base of refines)
      // Superseding the question a claim partly answers leaves the answer standing.
      if (!retired.has(base) || recordOf(base)?.status !== "open")
        rest("refines", base, unsettled(base));
    for (const base of derivedFrom)
      rest("was derived from", base, unsettled(base) ?? unproven(base));
    for (const account of reconciles)
      if (retired.has(account)) rest("reconciles", account, unsettled(account));
    if (reasons.length > 0) stale.set(address, reasons);

    if (conflicts.has(address) || stale.has(address)) continue;
    const [conflict] = reconciles
      .flatMap((account) => conflicts.get(account) ?? [])
      .toSorted((one, other) => orderOf(one) - orderOf(other));
    if (status === "tentative" && conflict !== undefined) {
      candidates.set(address, conflict);
      continue;
    }
    if (status === "open" || status === "conflicted") continue;
    const question = refines.find(
      (base) =>
        answers.has(base) ||
        (!retired.has(base) && recordOf(base)?.status === "open"),
    );
    if (question === undefined) standing.add(address);
    else answers.set(address, question);
  }

  /** What a claim stands in place of, directly or through other claims, oldest first. */
  const historyOf = (claim: ClaimRecord): ReplacedClaim[] => {
    const earlier = new Set(replacedClaims(claim));
    for (const address of earlier) {
      const record = recordOf(address);
      if (record) for (const next of replacedClaims(record)) earlier.add(next);
    }
    return [...earlier]
      .toSorted((one, other) => orderOf(one) - orderOf(other))
      .flatMap((address) => {
        const record = recordOf(address);
        const by = retired.has(address) ? "superseded" : "reconciled";
        return record ? [{ record, by }] : [];
      });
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
    historyOf,
  };
};

export type CompiledClaims = ReturnType<typeof compileClaims>;
