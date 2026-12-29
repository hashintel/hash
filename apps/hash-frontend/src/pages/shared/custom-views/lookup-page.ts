import { mergeDeep } from "@apollo/client/utilities";

import { linkedEndpoints, lookupFilter, visibleLinkFilter } from "./lookup";

import type { Lookup } from "./model";
import type { BaseUrl, EntityId, Timestamp } from "@blockprotocol/type-system";
import type {
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

export const lookupSnapshot = () => {
  const now = new Date().toISOString() as Timestamp;
  const bound = { kind: "inclusive" as const, limit: now };
  return {
    pinned: { axis: "transactionTime" as const, timestamp: now },
    variable: {
      axis: "decisionTime" as const,
      interval: { start: bound, end: bound },
    },
  };
};

const defaults = {
  limit: 200,
  includePermissions: false,
  includeDrafts: false,
};

const maxLinkedRequestsPerLoad = 6;

export type LookupRequest = Lookup & { linkType?: BaseUrl };

export type LookupPage = QueryEntitiesResponse & {
  snapshot: ReturnType<typeof lookupSnapshot>;
  total?: number;
  countedIds?: Set<EntityId>;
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
  summary?: {
    only: boolean;
    count: (
      filter: QueryEntitiesRequest["filter"],
      snapshot: ReturnType<typeof lookupSnapshot>,
    ) => Promise<number>;
  },
): Promise<LookupPage> => {
  const { direction } = lookup;
  const snapshot = previous?.snapshot ?? lookupSnapshot();
  const page = { ...defaults, temporalAxes: snapshot };
  let cursor = previous?.cursor;
  if (!entityId || (direction !== "outgoing" && direction !== "incoming")) {
    const filter = lookupFilter(lookup, entityId, sourceValue);
    const [total, rows] = await Promise.all([
      previous?.total ?? summary?.count(filter, snapshot),
      summary?.only
        ? { entities: [] }
        : read({
            ...page,
            cursor,
            includeEntityTypes: "closed",
            filter,
          }),
    ]);
    return { ...append(previous, rows), snapshot, total };
  }

  // Even pages with no matches consume the request budget for this action.
  // A link count alone can include duplicates and inaccessible endpoints.
  // For count-only cards summarize distinct endpoints of readable links.
  const seen = new Set(
    previous?.countedIds ?? previous?.entities.map((item) => item.entityId),
  );
  let total = previous?.total ?? 0;
  let pendingEndpoints = previous?.pendingEndpoints;
  let rows: QueryEntitiesResponse | undefined;
  for (let requests = 0; requests < maxLinkedRequestsPerLoad; requests++) {
    if (pendingEndpoints && summary?.only) {
      const filter = lookupFilter(
        lookup,
        entityId,
        undefined,
        pendingEndpoints.ids,
      );
      total += await summary.count(filter, snapshot);
      for (const id of pendingEndpoints.ids) {
        seen.add(id);
      }
      pendingEndpoints = undefined;
    } else if (pendingEndpoints) {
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
  return {
    ...result,
    cursor,
    pendingEndpoints,
    snapshot,
    ...(summary?.only ? { total, countedIds: seen } : {}),
  };
};
