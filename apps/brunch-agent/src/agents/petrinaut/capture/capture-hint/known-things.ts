import * as v from "valibot";

import { foldCommits, type NetStructure } from "@hashintel/brunch-agent";

import { latestNetDefinition } from "../../../../shared/conversation/net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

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
 * entities, folded from the history's commits, and the elements of the net
 * as the latest net result in the history shows it, which can be older than
 * what the person sees in the editor; and the open and tentative claims no
 * later claim supersedes.
 */
export const readKnown = (
  history: FlueConversationSnapshot,
): { things: KnownThing[]; openClaims: OpenClaim[] } => {
  const { state } = foldCommits(history);
  const entities = state.entities.map(
    ({ address, name, kind }): KnownThing => ({
      id: address,
      name,
      kind,
      source: "ledger",
    }),
  );
  const net = latestNetDefinition(history);
  const superseded = new Set(
    state.claims.flatMap((claim) => claim.supersedes ?? []),
  );
  return {
    things: [...entities, ...(net ? netElements(net.definition) : [])],
    openClaims: state.claims.flatMap(({ address, text, status }) =>
      (status === "open" || status === "tentative") && !superseded.has(address)
        ? [{ id: address, text, status }]
        : [],
    ),
  };
};

/** The known things alone; see {@link readKnown}. */
export const readKnownThings = (
  history: FlueConversationSnapshot,
): KnownThing[] => readKnown(history).things;

const nameKey = (name: string): string =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One known thing with the pattern that finds its whole name. */
interface NameMatcher {
  readonly thing: KnownThing;
  readonly pattern: RegExp;
}

/**
 * Patterns for the names that pick out exactly one known thing. When an
 * entity and a net element share a name, the entity stands for it; a name
 * two entities, or two elements, share links to nothing.
 */
export const nameMatchers = (known: readonly KnownThing[]): NameMatcher[] => {
  const byName = Map.groupBy(
    known.filter((thing) => nameKey(thing.name) !== ""),
    (thing) => nameKey(thing.name),
  );
  return [...byName.entries()].flatMap(([key, things]) => {
    const entities = things.filter((thing) => thing.source === "ledger");
    const [only, ...others] = entities.length > 0 ? entities : things;
    if (only === undefined || others.length > 0) return [];
    const words = key.split(" ").map(escapeRegExp).join("\\s+");
    return [
      {
        thing: only,
        pattern: new RegExp(
          `(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`,
          "giu",
        ),
      },
    ];
  });
};

/**
 * The known things whose whole name appears in `text`, ignoring case, on
 * word boundaries, in order of first appearance. A name found inside a
 * longer matched name ("Pump" in "Pump cut-out level") does not count.
 */
export const matchKnownNames = (
  text: string,
  matchers: readonly NameMatcher[],
): KnownThing[] => {
  const found = matchers.flatMap(({ thing, pattern }) =>
    [...text.matchAll(pattern)].map((match) => ({
      thing,
      start: match.index,
      end: match.index + match[0].length,
    })),
  );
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
