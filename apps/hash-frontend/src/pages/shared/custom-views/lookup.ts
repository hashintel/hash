import { splitEntityId } from "@blockprotocol/type-system";
import { generateEntityIdFilter } from "@local/hash-isomorphic-utils/graph-queries";

import {
  buildPropertyFilterClause,
  isPropertyFilterActive,
} from "../entities-visualizer/shared/property-filters/build-property-filter-clause";
import { filterSchema, type Lookup } from "./model";

import type { BaseUrl, EntityId, LinkData } from "@blockprotocol/type-system";
import type { Filter } from "@local/hash-graph-client";

// Both filter groups share the query budget, even when either uses "Match any".
export const checkedFilters = (lookup: Lookup) =>
  filterSchema.safeParse([
    ...(lookup.filters ?? []),
    ...(lookup.table?.filters ?? []),
  ]);

export const hasIncompleteFilters = (lookup: Lookup) => {
  const parsed = checkedFilters(lookup);
  return (
    (lookup.direction === "matching" && !lookup.comparison?.source) ||
    !parsed.success ||
    parsed.data.some((filter) => !isPropertyFilterActive(filter))
  );
};

export const isMatchValue = (
  value: unknown,
): value is string | number | boolean =>
  (typeof value === "string" && value.length <= 2048 && value.trim() !== "") ||
  (typeof value === "number" && Number.isFinite(value)) ||
  typeof value === "boolean";

export const visibleLinkFilter = (
  direction: Lookup["direction"],
  source: EntityId | EntityId[],
  linkType?: BaseUrl,
): Filter => {
  const endpoint = direction === "outgoing" ? "leftEntity" : "rightEntity";
  const endpointIs = (entityId: EntityId): Filter[] => {
    const [webId, uuid] = splitEntityId(entityId);
    return [
      { equal: [{ path: [endpoint, "webId"] }, { parameter: webId }] },
      { equal: [{ path: [endpoint, "uuid"] }, { parameter: uuid }] },
    ];
  };
  const all: Filter[] = [
    ...(Array.isArray(source)
      ? [{ any: source.map((id) => ({ all: endpointIs(id) })) }]
      : endpointIs(source)),
    { equal: [{ path: ["archived"] }, { parameter: false }] },
  ];
  if (linkType) {
    all.push({
      equal: [{ path: ["type", "baseUrl"] }, { parameter: linkType }],
    });
  }
  return { all };
};

export const linkedEndpoints = (
  direction: Lookup["direction"],
  source: EntityId | EntityId[],
  links: { linkData?: LinkData }[],
) => {
  const sources = new Set([source].flat());
  const ids = new Set<EntityId>();
  for (const { linkData } of links) {
    if (!linkData) {
      continue;
    }
    const { leftEntityId, rightEntityId } = linkData;
    if (direction === "outgoing" && sources.has(leftEntityId)) {
      ids.add(rightEntityId);
    } else if (direction === "incoming" && sources.has(rightEntityId)) {
      ids.add(leftEntityId);
    }
  }
  return [...ids];
};

export const lookupFilter = (
  lookup: Lookup,
  entityId?: EntityId,
  sourceValue?: unknown,
  endpoints?: EntityId[],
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
      if (!endpoints?.length) {
        return { any: [] };
      }
      all.push({
        any: endpoints.map((id) =>
          generateEntityIdFilter({ entityId: id, includeArchived: true }),
        ),
      });
    }
  }
  const parsed = checkedFilters(lookup);
  if (!parsed.success) {
    return { any: [] };
  }
  const sharedCount = lookup.filters?.length ?? 0;
  for (const { filters, match } of [
    { filters: parsed.data.slice(0, sharedCount), match: lookup.match },
    { filters: parsed.data.slice(sharedCount), match: lookup.table?.match },
  ]) {
    if (!filters.length) {
      continue;
    }
    const clauses: Filter[] = [];
    for (const filter of filters) {
      const clause = buildPropertyFilterClause(filter);
      if (!clause) {
        return { any: [] };
      }
      clauses.push(clause);
    }
    // A table can narrow a view, never expand it beyond its scope.
    all.push(match === "any" ? { any: clauses } : { all: clauses });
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
