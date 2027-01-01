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

/** One claim resting on another, before asking whether anything is wrong with that. */
type Rest = Pick<StaleReason, "rests" | "on"> & { readonly address: string };

/**
 * What the claims' edges come to: which claims are replaced, which conflict,
 * and where each of the others belongs on the map. Every edge names a claim
 * recorded earlier, but support can come from a later one: a conclusion from a
 * reconciled claim stands while a claim that reconciles it does. So failure
 * spreads from its causes to what rests on them, in either direction, and
 * claims that only rest on each other in a circle hold.
 *
 * Time grows with the claims and edges, plus two costs that can outgrow them
 * in a dense graph: filling a set of current claims for each distinct list of
 * successors, by reading every distinct set those successors stand under, and
 * comparing each distinct pair of filled sets once when both hold several
 * claims. A set of one claim takes a lookup whenever an edge is checked. The
 * reading can far exceed the size of the sets it fills. A chain shares one
 * set, and so do claims with the same successors. Histories cost what is read:
 * each walks back through the edges, and claims share one only when they
 * replace the same claims in the same order.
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

  const compared = new Map<
    ReadonlySet<string>,
    Map<ReadonlySet<string>, boolean>
  >();
  /** Whether one current claim now stands for both. Only sets of several are worth remembering: any other comparison is a lookup. */
  const areJoint = (one: string, other: string) => {
    const [a, b] = [standsUnder(one), standsUnder(other)];
    if (a === b) return true;
    if (a.size === 1 || b.size === 1) return !a.isDisjointFrom(b);
    const known = compared.get(a)?.get(b) ?? compared.get(b)?.get(a);
    if (known !== undefined) return known;
    const joint = !a.isDisjointFrom(b);
    const withA = compared.get(a) ?? new Map<ReadonlySet<string>, boolean>();
    compared.set(a, withA.set(b, joint));
    return joint;
  };

  /** Contradictions between claims that no one claim now stands for. */
  const disputes = claims.flatMap(({ address, contradicts = [] }) => {
    if (retired.has(address)) return [];
    return contradicts
      .filter((target) => !retired.has(target) && !areJoint(target, address))
      .map((target) => ({ address, target }));
  });
  /** Each claim contested itself, with what contests it or what it reconciles. */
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

  /** Each tentative claim that names an account in a conflict to reconcile, with the earliest such conflict. */
  const proposals = new Map<string, string>();
  /** The proposals, and what adds to one at any depth. What refines an open question only answers that. */
  const proposed = new Set<string>();
  for (const { address, status, refines = [], reconciles = [] } of claims) {
    const earliest = reconciles
      .flatMap((account) => conflicts.get(account) ?? [])
      .reduce((least, one) => Math.min(least, orderOf(one)), Infinity);
    const conflict = claims[earliest]?.address;
    if (status === "tentative" && conflict !== undefined)
      proposals.set(address, conflict);
    if (
      proposals.has(address) ||
      refines.some(
        (base) => proposed.has(base) && recordOf(base)?.status !== "open",
      )
    )
      proposed.add(address);
  }

  /** What each claim that isn't superseded rests on, in the order its reasons are given. */
  const rests = claims.flatMap((claim): Rest[] => {
    const { address, refines = [], derivedFrom = [], reconciles = [] } = claim;
    if (retired.has(address)) return [];
    const lost = reconciles.filter((account) => retired.has(account));
    const on = (kind: StaleReason["rests"], bases: readonly string[]) =>
      bases
        .flatMap((base) => recordOf(base) ?? [])
        .map((record) => ({ address, rests: kind, on: record }));
    return [
      // Superseding the question a claim partly answers leaves the answer standing.
      ...on("refines", refines).filter(
        ({ on: base }) => !retired.has(base.address) || base.status !== "open",
      ),
      ...on("was derived from", derivedFrom),
      // Only a confirmed claim with every account left stands in place of them.
      ...on(
        "reconciles",
        claim.status === "confirmed" && lost.length === 0 ? reconciles : lost,
      ),
    ];
  });

  /** Claims that support no conclusion, but for one that a current claim stands for together with them. */
  const failing = new Set(joined.keys());
  for (const { address, status } of current)
    if (status === "open" || status === "conflicted" || proposed.has(address))
      failing.add(address);
  const goneStale = new Set<string>();
  /** What is wrong with the claim another rests on, if anything is. */
  const problemWith = ({ address, rests: kind, on }: Rest) => {
    const base = on.address;
    if (retired.has(base)) return "was superseded";
    // One claim stands for a reconciling claim and its accounts.
    if (kind === "reconciles")
      return goneStale.has(base) ? "is stale" : undefined;
    if (kind === "refines" && replacedBy.has(base) && !replacedBy.has(address))
      return "was reconciled";
    const fails =
      (kind === "refines"
        ? conflicts.has(base) ||
          (on.status === "conflicted" && !replacedBy.has(base))
        : failing.has(base)) && !areJoint(base, address);
    if (fails && conflicts.has(base)) return "is in a conflict";
    if (goneStale.has(base)) return "is stale";
    if (!fails) return undefined;
    if (replacedBy.has(base))
      return "is reconciled only by a claim that does not stand";
    if (on.status === "open") return "is an open question";
    if (on.status === "conflicted") return "has conflicting accounts";
    return proposals.has(base)
      ? "only proposes to reconcile a conflict"
      : "only adds to a proposal to reconcile a conflict";
  };

  const restingOn = new Map<string, Rest[]>();
  for (const rest of rests) add(restingOn, rest.on.address, rest);
  /** For each replaced claim, the claims in its place that don't fail. */
  const support = new Map(
    [...replacedBy].map(([address, by]) => [address, new Set(by)]),
  );
  const waiting = claims.map(({ address }) => address);
  // This also visits what is pushed on the way: a claim again once it fails, and once it is stale.
  for (const base of waiting) {
    for (const rest of restingOn.get(base) ?? []) {
      if (goneStale.has(rest.address) || problemWith(rest) === undefined)
        continue;
      goneStale.add(rest.address);
      failing.add(rest.address);
      waiting.push(rest.address);
    }
    if (!failing.has(base)) continue;
    for (const account of replacedClaims(base)) {
      const left = support.get(account);
      left?.delete(base);
      if (left?.size !== 0 || failing.has(account)) continue;
      failing.add(account);
      waiting.push(account);
    }
  }

  /** Why each stale claim is stale, a reconciled one included. */
  const stale = new Map<string, StaleReason[]>();
  for (const rest of rests) {
    const problem = problemWith(rest);
    if (problem === undefined) continue;
    const see = problem === "is stale" ? undefined : under.get(rest.on.address);
    add(stale, rest.address, {
      rests: rest.rests,
      on: rest.on,
      problem,
      see: see ?? new Set(),
    });
  }

  /** What a claim adds to and is shown under: an open question, a proposed reconciliation, or another such claim. */
  const answers = new Map<string, string>();
  /** Each tentative claim proposed to reconcile a conflict, with that conflict. */
  const candidates = new Map<string, string>();
  const standing = new Set<string>();
  for (const { address, status, refines = [] } of current) {
    if (conflicts.has(address) || stale.has(address)) continue;
    const conflict = proposals.get(address);
    if (conflict !== undefined) {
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
