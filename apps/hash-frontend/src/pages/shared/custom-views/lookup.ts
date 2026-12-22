import { splitEntityId } from "@blockprotocol/type-system";

import {
  buildPropertyFilterClause,
  isPropertyFilterActive,
} from "../entities-visualizer/shared/property-filters/build-property-filter-clause";
import { filterSchema, type Lookup } from "./model";

import type { EntityId } from "@blockprotocol/type-system";
import type { Filter } from "@local/hash-graph-client";

export const hasIncompleteFilters = (lookup: Lookup) =>
  (lookup.direction === "matching" && !lookup.comparison?.source) ||
  (!!lookup.filters &&
    (!filterSchema.safeParse(lookup.filters).success ||
      lookup.filters.some((filter) => !isPropertyFilterActive(filter))));

export const isMatchValue = (
  value: unknown,
): value is string | number | boolean =>
  (typeof value === "string" && value.length <= 2048 && value.trim() !== "") ||
  (typeof value === "number" && Number.isFinite(value)) ||
  typeof value === "boolean";

export const lookupFilter = (
  lookup: Lookup,
  entityId?: EntityId,
  sourceValue?: unknown,
): Filter => {
  const all: Filter[] = [
    {
      equal: [{ path: ["type", "baseUrl"] }, { parameter: lookup.typeBaseUrl }],
    },
    { equal: [{ path: ["archived"] }, { parameter: false }] },
  ];
  if (lookup.direction !== "instances") {
    if (!entityId) {
      throw new Error("A linked entity lookup needs a source entity.");
    }
    const [webId, uuid] = splitEntityId(entityId);
    if (lookup.direction === "matching") {
      if (!lookup.comparison?.source || !isMatchValue(sourceValue)) {
        return { any: [] };
      }
      all.push(
        {
          equal: [
            { path: ["properties", lookup.comparison.target] },
            { parameter: sourceValue },
          ],
        },
        {
          not: {
            all: [
              { equal: [{ path: ["webId"] }, { parameter: webId }] },
              { equal: [{ path: ["uuid"] }, { parameter: uuid }] },
            ],
          },
        },
      );
    } else {
      const endpoint: [string, string] =
        lookup.direction === "outgoing"
          ? ["incomingLinks", "leftEntity"]
          : ["outgoingLinks", "rightEntity"];
      all.push(
        { equal: [{ path: [...endpoint, "webId"] }, { parameter: webId }] },
        { equal: [{ path: [...endpoint, "uuid"] }, { parameter: uuid }] },
        { equal: [{ path: [endpoint[0], "archived"] }, { parameter: false }] },
      );
    }
  }
  if (lookup.filters?.length) {
    const parsed = filterSchema.safeParse(lookup.filters);
    if (!parsed.success) {
      return { any: [] };
    }
    const clauses: Filter[] = [];
    for (const filter of parsed.data) {
      const clause = buildPropertyFilterClause(filter);
      if (!clause) {
        return { any: [] };
      }
      clauses.push(clause);
    }
    // "Any" applies only to user conditions. Type, archive and link constraints always apply.
    all.push(lookup.match === "any" ? { any: clauses } : { all: clauses });
  }
  return { all };
};

export const summarizeValues = (
  entries: { value: unknown; dataTypeId?: string | null }[],
) => {
  let count = 0;
  let sum = 0;
  let maximum = -Infinity;
  let unit: string | null | undefined;
  for (const { value, dataTypeId } of entries) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      continue;
    }
    // A single property can allow several units, such as metres and feet.
    if (count && unit !== dataTypeId) {
      return "mixed" as const;
    }
    unit = dataTypeId;
    count++;
    sum += value;
    maximum = Math.max(maximum, value);
  }
  return count ? { count, sum, average: sum / count, maximum } : null;
};
