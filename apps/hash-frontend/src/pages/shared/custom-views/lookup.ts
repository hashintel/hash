import { splitEntityId } from "@blockprotocol/type-system";
import { generateEntityIdFilter } from "@local/hash-isomorphic-utils/graph-queries";

import {
  buildPropertyFilterClause,
  isPropertyFilterActive,
} from "../entities-visualizer/shared/property-filters/build-property-filter-clause";
import { filterSchema, type Lookup } from "./model";

import type { EntityId, LinkData } from "@blockprotocol/type-system";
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

export const visibleLinkFilter = (
  direction: Lookup["direction"],
  entityId: EntityId,
): Filter => {
  const [webId, uuid] = splitEntityId(entityId);
  const endpoint = direction === "outgoing" ? "leftEntity" : "rightEntity";
  return {
    all: [
      { equal: [{ path: [endpoint, "webId"] }, { parameter: webId }] },
      { equal: [{ path: [endpoint, "uuid"] }, { parameter: uuid }] },
      { equal: [{ path: ["archived"] }, { parameter: false }] },
    ],
  };
};

export const linkedEndpoints = (
  direction: Lookup["direction"],
  entityId: EntityId,
  links: { linkData?: LinkData }[],
) => {
  const ids = new Set<EntityId>();
  for (const { linkData } of links) {
    if (direction === "outgoing" && linkData?.leftEntityId === entityId) {
      ids.add(linkData.rightEntityId);
    } else if (
      direction === "incoming" &&
      linkData?.rightEntityId === entityId
    ) {
      ids.add(linkData.leftEntityId);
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
