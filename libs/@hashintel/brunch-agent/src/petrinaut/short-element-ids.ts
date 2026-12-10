import { elementIds } from "./net-element-lookup";
import { netElementKinds } from "./petrinaut-tool-effects";

import type { NetStructure } from "./net-readers";

const assignedIds = Symbol("assignedIds");

/** The fewest characters of a stored ID a short ID takes. */
const minimumLength = 4;

/**
 * A stored ID's shape: Petrinaut stores every element ID as a lowercase
 * UUID. A net read comes from the browser, so its IDs can be anything; only
 * one with this shape gets a short ID.
 */
const storedIdShape =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Any stored ID, to complete a prefix with. */
const someStoredId = "00000000-0000-0000-0000-000000000000";

/**
 * Whether a written ID could be read as a short ID: a proper prefix of a
 * lowercase UUID, of at least four characters, which is every short ID the
 * assignment can give. Lowercase hex digits, with a hyphen wherever a UUID
 * has one, and never a whole UUID. An ID the model gives an element it
 * creates must not, or a later element's short ID could equal it.
 */
export const readsAsShortId = (written: string): boolean =>
  written.length >= minimumLength &&
  written.length < someStoredId.length &&
  storedIdShape.test(`${written}${someStoredId.slice(written.length)}`);

/**
 * The short ID each net element was first recorded under, in both directions.
 * A short ID is the shortest prefix of the element's stored ID, a lowercase
 * UUID, of at least four characters, that no element assigned before it
 * holds. A stored ID of any other shape gets none: it is shown and written
 * whole, and a full ID resolves as written. Since a short ID is a prefix of a
 * UUID, finding one takes at most 32 steps, however long a net read's IDs
 * are. An assignment is never revised and never reused, so an element keeps
 * its short ID after it is removed, and no other element takes it.
 */
export interface ShortElementIds {
  /** The short ID of a stored element ID; undefined for an ID no net result has held, or one that isn't a lowercase UUID. */
  readonly shortOf: (storedId: string) => string | undefined;
  /** The stored ID a written reference names: an exact match on an assigned short ID, never a prefix search. */
  readonly storedOf: (written: string) => string | undefined;
  /** The net result that first held a stored element ID, by its tool call ID; undefined for an ID that isn't a lowercase UUID. */
  readonly sourceOf: (storedId: string) => string | undefined;
  /** The assignment itself, which only this module reads. */
  readonly [assignedIds]: Assignment;
}

interface Assigned {
  readonly short: string;
  readonly source: string;
}

interface Assignment {
  readonly byStored: ReadonlyMap<string, Assigned>;
  readonly byShort: ReadonlyMap<string, string>;
}

const assignmentOf = (
  byStored: ReadonlyMap<string, Assigned>,
  byShort: ReadonlyMap<string, string>,
): ShortElementIds => ({
  shortOf: (storedId) => byStored.get(storedId)?.short,
  storedOf: (written) => byShort.get(written),
  sourceOf: (storedId) => byStored.get(storedId)?.source,
  [assignedIds]: { byStored, byShort },
});

/** No element has a short ID yet. */
export const noShortElementIds: ShortElementIds = assignmentOf(
  new Map(),
  new Map(),
);

/**
 * The stored IDs of a net's elements, in `netElementKinds` order and then the
 * net's order. An arc has no short ID of its own: its generated ID is shown
 * with each of the IDs inside it shortened.
 */
const shortenableIds = (net: NetStructure): string[] =>
  netElementKinds.flatMap((kind) =>
    kind === "arc" ? [] : elementIds(net, kind),
  );

/**
 * `assigned`, with each element of `net` it lacks added under the net result
 * `source`, if its stored ID is a lowercase UUID. No earlier assignment
 * changes.
 */
export const withElementsOf = (
  assigned: ShortElementIds,
  { net, source }: { readonly net: NetStructure; readonly source: string },
): ShortElementIds => {
  const held = assigned[assignedIds];
  let byStored: Map<string, Assigned> | undefined;
  let byShort: Map<string, string> | undefined;
  for (const storedId of shortenableIds(net)) {
    if (
      !storedIdShape.test(storedId) ||
      (byStored ?? held.byStored).has(storedId)
    )
      continue;
    byStored ??= new Map(held.byStored);
    byShort ??= new Map(held.byShort);
    let length = minimumLength;
    while (length < storedId.length && byShort.has(storedId.slice(0, length)))
      length += 1;
    const short = storedId.slice(0, length);
    byStored.set(storedId, { short, source });
    byShort.set(short, storedId);
  }
  return byStored === undefined || byShort === undefined
    ? assigned
    : assignmentOf(byStored, byShort);
};

/** One recorded net result: the net it held and its tool call ID. */
export interface RecordedNetResult {
  readonly net: NetStructure;
  readonly source: string;
}

/** The assignment over net results in canonical order. */
export const shortElementIdsOf = (
  results: Iterable<RecordedNetResult>,
  assigned: ShortElementIds = noShortElementIds,
): ShortElementIds => {
  let current = assigned;
  for (const result of results) current = withElementsOf(current, result);
  return current;
};
