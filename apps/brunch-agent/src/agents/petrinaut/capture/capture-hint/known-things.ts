import * as v from "valibot";

import {
  foldCommits,
  type FoldedLedger,
  type NetStructure,
} from "@hashintel/brunch-agent";

import { latestNetDefinition } from "../../../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

type LedgerState = FoldedLedger["state"];

/** A Ledger entity or a net element the hint can point at by name. */
export interface KnownThing {
  readonly id: string;
  readonly name: string;
  /** The entity's kind, or the element's type (`place`, `transition`, …). */
  readonly kind: string;
  readonly source: "ledger" | "net";
}

/** The net's collections whose items carry a name, by the type each holds. */
const namedCollections = {
  places: "place",
  transitions: "transition",
  types: "type",
  differentialEquations: "equation",
  parameters: "parameter",
  scenarios: "scenario",
  metrics: "metric",
} as const satisfies Partial<Record<keyof NetStructure, string>>;

const namedItemSchema = v.looseObject({ id: v.string(), name: v.string() });

/** The elements of a net, by id, name and type. */
export const netElements = (definition: NetStructure): KnownThing[] =>
  Object.entries(namedCollections).flatMap(([collection, kind]) => {
    const items: unknown =
      definition[collection as keyof typeof namedCollections];
    return Array.isArray(items)
      ? items.flatMap((item: unknown) =>
          v.is(namedItemSchema, item)
            ? [{ id: item.id, name: item.name, kind, source: "net" as const }]
            : [],
        )
      : [];
  });

/** An open or tentative claim: something Brunch is still waiting on. */
export interface OpenClaim {
  readonly id: string;
  readonly text: string;
  readonly status: "open" | "tentative";
}

/**
 * What the conversation knows at the start of a turn: the Ledger's current
 * entities, and the elements of `net`, the latest net the history shows,
 * which can be older than what the person sees in the editor; and the open
 * and tentative claims no later claim supersedes.
 */
export const readKnownFrom = ({
  state,
  net,
}: {
  readonly state: LedgerState;
  readonly net: NetStructure | undefined;
}): { things: KnownThing[]; openClaims: OpenClaim[] } => {
  const entities = state.entities.map(
    ({ address, name, kind }): KnownThing => ({
      id: address,
      name,
      kind,
      source: "ledger",
    }),
  );
  const superseded = new Set(
    state.claims.flatMap((claim) => claim.supersedes ?? []),
  );
  return {
    things: [...entities, ...(net ? netElements(net) : [])],
    openClaims: state.claims.flatMap(({ address, text, status }) =>
      (status === "open" || status === "tentative") && !superseded.has(address)
        ? [{ id: address, text, status }]
        : [],
    ),
  };
};

/** {@link readKnownFrom} over the history's Ledger and latest net. */
export const readKnown = (
  history: FlueConversationSnapshot,
): { things: KnownThing[]; openClaims: OpenClaim[] } =>
  readKnownFrom({
    state: foldCommits(history).state,
    net: latestNetDefinition(history)?.definition,
  });

/** The known things alone; see {@link readKnown}. */
export const readKnownThings = (
  history: FlueConversationSnapshot,
): KnownThing[] => readKnown(history).things;

const nameKey = (name: string): string =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

/** One character of a name, or a run of whitespace (`" "`), and what follows it. */
interface NameNode {
  readonly next: Map<string, NameNode>;
  /** The known things whose whole name ends here. */
  readonly things: KnownThing[];
}

/** The names that pick out exactly one known thing, one character per step. */
export interface NameIndex {
  readonly root: NameNode;
}

const letterOrDigit = /[\p{L}\p{N}]/u;
const whitespace = /\s/;

/** The code point at `at`, as a string; empty past the end. */
const charAt = (text: string, at: number): string => {
  const code = text.codePointAt(at);
  return code === undefined ? "" : String.fromCodePoint(code);
};

/** The code point that ends just before `at`. */
const charBefore = (text: string, at: number): string => {
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2
    ? charAt(text, at - 2)
    : text.charAt(at - 1);
};

/**
 * Characters whose simple case folding differs from what changing their
 * case gives: dotless i folds to itself, and these three to the character
 * that shares their folding.
 */
const foldExceptions = new Map([
  ["\u0131", "\u0131"],
  ["\u1FD3", "\u0390"],
  ["\u1FE3", "\u03B0"],
  ["\uFB05", "\uFB06"],
]);

/**
 * A character as compared ignoring case, by its simple case folding: as a
 * regular expression's `iu` flags compare it.
 */
const fold = (char: string): string => {
  const exception = foldExceptions.get(char);
  if (exception !== undefined) return exception;
  const folded = char.toUpperCase().toLowerCase();
  if (folded.length === char.length) return folded;
  const lower = char.toLowerCase();
  return lower.length === char.length ? lower : char;
};

/** The known things whose name, as matched, is no longer than `longest`, each with that name. */
const keyedNames = (
  known: readonly KnownThing[],
  longest: number,
): { key: string; thing: KnownThing }[] =>
  known.flatMap((thing) => {
    const key = nameKey(thing.name);
    return key !== "" && key.length <= longest ? [{ key, thing }] : [];
  });

/**
 * The characters of the names {@link nameMatchers} would match with the
 * same `longest`: each name as matched, whitespace runs taken as one space.
 */
export const matchedNameChars = (
  known: readonly KnownThing[],
  { longest = Infinity }: { readonly longest?: number } = {},
): number =>
  keyedNames(known, longest).reduce((sum, { key }) => sum + key.length, 0);

/**
 * The names that pick out exactly one known thing. When an entity and a net
 * element share a name, the entity stands for it; a name two entities, or
 * two elements, share links to nothing. A name longer than `longest` could
 * match no text of that length, so is left out.
 */
export const nameMatchers = (
  known: readonly KnownThing[],
  { longest = Infinity }: { readonly longest?: number } = {},
): NameIndex => {
  const root: NameNode = { next: new Map(), things: [] };
  const byName = Map.groupBy(keyedNames(known, longest), ({ key }) => key);
  for (const [key, keyed] of byName) {
    const things = keyed.map(({ thing }) => thing);
    const entities = things.filter((thing) => thing.source === "ledger");
    const [only, ...others] = entities.length > 0 ? entities : things;
    if (only === undefined || others.length > 0) continue;
    let node = root;
    for (const char of key) {
      const step = char === " " ? " " : fold(char);
      let next = node.next.get(step);
      if (next === undefined) {
        next = { next: new Map(), things: [] };
        node.next.set(step, next);
      }
      node = next;
    }
    node.things.push(only);
  }
  return { root };
};

/**
 * Every whole name that starts at `start`, on word boundaries, ignoring case,
 * with any run of whitespace standing for a space. The work is the length
 * of the longest name that matches there.
 */
const namesStartingAt = (
  text: string,
  start: number,
  root: NameNode,
): { thing: KnownThing; end: number }[] => {
  const found: { thing: KnownThing; end: number }[] = [];
  let node = root;
  let at = start;
  for (;;) {
    if (node.things.length > 0 && !letterOrDigit.test(charAt(text, at)))
      for (const thing of node.things) found.push({ thing, end: at });
    const char = charAt(text, at);
    if (char === "") return found;
    if (whitespace.test(char)) {
      const spaced = node.next.get(" ");
      if (spaced === undefined) return found;
      while (whitespace.test(text.charAt(at))) at++;
      node = spaced;
    } else {
      const next = node.next.get(fold(char));
      if (next === undefined) return found;
      node = next;
      at += char.length;
    }
  }
};

/**
 * The known things whose whole name appears in `text`, ignoring case, on
 * word boundaries, in order of first appearance. A name found inside a
 * longer matched name ("Pump" in "Pump cut-out level") does not count, and
 * one name's matches do not overlap each other. One pass over `text`.
 */
export const matchKnownNames = (
  text: string,
  { root }: NameIndex,
): KnownThing[] => {
  const found: { thing: KnownThing; start: number; end: number }[] = [];
  const matchedUntil = new Map<KnownThing, number>();
  for (let start = 0; start < text.length; start += charAt(text, start).length)
    if (start === 0 || !letterOrDigit.test(charBefore(text, start)))
      for (const { thing, end } of namesStartingAt(text, start, root))
        if (start >= (matchedUntil.get(thing) ?? 0)) {
          found.push({ thing, start, end });
          matchedUntil.set(thing, end);
        }
  // In order of start, longest first, a match lies inside a longer one
  // exactly when an earlier match reaches past its end, or reaches its end
  // from further left.
  let reach = { start: Infinity, end: -Infinity };
  const outermost = found
    .toSorted((left, right) => left.start - right.start || right.end - left.end)
    .filter((match) => {
      const inside =
        reach.end > match.end ||
        (reach.end === match.end && reach.start < match.start);
      if (match.end > reach.end) reach = match;
      return !inside;
    });
  return [...new Set(outermost.map(({ thing }) => thing))];
};
