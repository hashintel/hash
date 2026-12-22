import { mergeDeep } from "@apollo/client/utilities";

import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { linkedEndpoints, lookupFilter, visibleLinkFilter } from "./lookup";

import type { Lookup } from "./model";
import type { EntityId } from "@blockprotocol/type-system";
import type {
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

const page = {
  limit: 200,
  temporalAxes: currentTimeInstantTemporalAxes,
  includePermissions: false,
  includeDrafts: false,
};

const append = (
  previous: QueryEntitiesResponse | undefined,
  next: QueryEntitiesResponse,
): QueryEntitiesResponse => ({
  ...next,
  entities: [...(previous?.entities ?? []), ...next.entities],
  closedMultiEntityTypes: mergeDeep(
    previous?.closedMultiEntityTypes ?? {},
    next.closedMultiEntityTypes ?? {},
  ),
});

export const loadLookupPage = async (
  read: (request: QueryEntitiesRequest) => Promise<QueryEntitiesResponse>,
  lookup: Lookup,
  entityId?: EntityId,
  sourceValue?: unknown,
  previous?: QueryEntitiesResponse,
): Promise<QueryEntitiesResponse> => {
  const { direction } = lookup;
  let cursor = previous?.cursor;
  if (!entityId || (direction !== "outgoing" && direction !== "incoming")) {
    return append(
      previous,
      await read({
        ...page,
        cursor,
        includeEntityTypes: "closed",
        filter: lookupFilter(lookup, entityId, sourceValue),
      }),
    );
  }

  // A link page can yield no visible rows. Continue past those pages, keeping
  // the endpoint filter bounded to one page of authorized links at a time.
  const seen = new Set(previous?.entities.map((item) => item.entityId));
  do {
    const links = await read({
      ...page,
      cursor,
      filter: visibleLinkFilter(direction, entityId),
    });
    cursor = links.cursor;
    const ids = linkedEndpoints(direction, entityId, links.entities).filter(
      (id) => !seen.has(id),
    );
    if (!ids.length) {
      continue;
    }
    const filter = lookupFilter(lookup, entityId, undefined, ids);
    let rows: QueryEntitiesResponse | undefined;
    do {
      const next: QueryEntitiesResponse = await read({
        ...page,
        filter,
        includeEntityTypes: "closed",
        cursor: rows?.cursor,
      });
      rows = append(rows, next);
    } while (rows.cursor);
    if (rows.entities.length) {
      // Only the outer cursor tells the dashboard whether totals are final.
      return append(previous, { ...rows, cursor });
    }
  } while (cursor);
  return { ...previous, entities: previous?.entities ?? [], cursor: undefined };
};
