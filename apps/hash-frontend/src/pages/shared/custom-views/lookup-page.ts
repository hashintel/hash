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

type Pending = {
  ids: EntityId[];
  cursor?: QueryEntitiesResponse["cursor"];
};

export type LookupPage = QueryEntitiesResponse & {
  snapshot: ReturnType<typeof lookupSnapshot>;
  total?: number;
  countedIds?: Set<EntityId>;
  // A link page and its endpoints have independent cursors. Keep the exact
  // authorized IDs when resuming partway through an endpoint query.
  pendingEndpoints?: Pending;
  // For a lookup through another type: the entities found by the first link,
  // then those the viewer can read, whose own links are still to be followed.
  pendingThrough?: Pending;
  pendingSources?: Pending;
};

export const hasMorePages = ({
  cursor,
  pendingEndpoints,
  pendingThrough,
  pendingSources,
}: Partial<LookupPage>) =>
  !!(cursor ?? pendingEndpoints ?? pendingThrough ?? pendingSources);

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
  const { direction, through } = lookup;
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
  if (through) {
    // The second link can lead back to the entity the lookup started from.
    seen.add(entityId);
  }
  let total = previous?.total ?? 0;
  let { pendingEndpoints, pendingThrough, pendingSources } = previous ?? {};
  const unseen = (ids: EntityId[]): Pending | undefined => {
    const remaining = ids.filter((id) => !seen.has(id));
    return remaining.length ? { ids: remaining } : undefined;
  };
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
    } else if (through && pendingSources) {
      const { ids } = pendingSources;
      const links = await read({
        ...page,
        cursor: pendingSources.cursor,
        filter: visibleLinkFilter(through.direction, ids, lookup.linkType),
      });
      pendingSources = links.cursor ? { ids, cursor: links.cursor } : undefined;
      pendingEndpoints = unseen(
        linkedEndpoints(through.direction, ids, links.entities),
      );
    } else if (through && pendingThrough) {
      // Reading a link does not imply permission to read the entity it leads to.
      const { ids } = pendingThrough;
      const readable = await read({
        ...page,
        cursor: pendingThrough.cursor,
        filter: lookupFilter(
          { direction, typeBaseUrl: through.typeBaseUrl, columns: [] },
          entityId,
          undefined,
          ids,
        ),
      });
      pendingThrough = readable.cursor
        ? { ids, cursor: readable.cursor }
        : undefined;
      pendingSources = readable.entities.length
        ? { ids: readable.entities.map((item) => item.entityId) }
        : undefined;
    } else {
      const links = await read({
        ...page,
        cursor,
        filter: visibleLinkFilter(
          direction,
          entityId,
          through ? undefined : lookup.linkType,
        ),
      });
      cursor = links.cursor;
      const ids = linkedEndpoints(direction, entityId, links.entities);
      if (through) {
        pendingThrough = ids.length ? { ids } : undefined;
      } else {
        pendingEndpoints = unseen(ids);
      }
    }
    if (
      !pendingEndpoints &&
      (rows?.entities.length ||
        !hasMorePages({ cursor, pendingThrough, pendingSources }))
    ) {
      break;
    }
  }
  const result = rows ? append(previous, rows) : (previous ?? { entities: [] });
  return {
    ...result,
    cursor,
    pendingEndpoints,
    pendingThrough,
    pendingSources,
    snapshot,
    ...(summary?.only ? { total, countedIds: seen } : {}),
  };
};
