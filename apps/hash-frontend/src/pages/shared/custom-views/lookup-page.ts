import { mergeDeep } from "@apollo/client/utilities";

import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { linkedEndpoints, lookupFilter, visibleLinkFilter } from "./lookup";

import type { Lookup } from "./model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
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

const maxLinkedRequestsPerLoad = 6;

export type LookupRequest = Lookup & { linkType?: BaseUrl };

export type LookupPage = QueryEntitiesResponse & {
  // A link page and its endpoints have independent cursors. Keep the exact
  // authorized IDs when resuming partway through an endpoint query.
  pendingEndpoints?: {
    ids: EntityId[];
    cursor?: QueryEntitiesResponse["cursor"];
  };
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
  lookup: LookupRequest,
  entityId?: EntityId,
  sourceValue?: unknown,
  previous?: LookupPage,
): Promise<LookupPage> => {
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

  // Even pages with no matches consume the request budget for this action.
  const seen = new Set(previous?.entities.map((item) => item.entityId));
  let pendingEndpoints = previous?.pendingEndpoints;
  let rows: QueryEntitiesResponse | undefined;
  for (let requests = 0; requests < maxLinkedRequestsPerLoad; requests++) {
    if (pendingEndpoints) {
      const next = await read({
        ...page,
        filter: lookupFilter(lookup, entityId, undefined, pendingEndpoints.ids),
        includeEntityTypes: "closed",
        cursor: pendingEndpoints.cursor,
      });
      rows = append(rows, next);
      pendingEndpoints = next.cursor
        ? { ids: pendingEndpoints.ids, cursor: next.cursor }
        : undefined;
    } else {
      const links = await read({
        ...page,
        cursor,
        filter: visibleLinkFilter(direction, entityId, lookup.linkType),
      });
      cursor = links.cursor;
      const ids = linkedEndpoints(direction, entityId, links.entities).filter(
        (id) => !seen.has(id),
      );
      pendingEndpoints = ids.length ? { ids } : undefined;
    }
    if (!pendingEndpoints && (!cursor || rows?.entities.length)) {
      break;
    }
  }
  const result = rows ? append(previous, rows) : (previous ?? { entities: [] });
  return { ...result, cursor, pendingEndpoints };
};
