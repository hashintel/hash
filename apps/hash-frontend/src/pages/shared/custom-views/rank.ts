import { splitEntityId } from "@blockprotocol/type-system";
import { generateEntityIdFilter } from "@local/hash-isomorphic-utils/graph-queries";

import { lookupSnapshot } from "./lookup-page";

import type { Metric } from "./model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type { Filter } from "@local/hash-graph-client";
import type {
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

export type LinkRank = Extract<Metric, { linkType: BaseUrl }>;
export type Score<T> = { row: T; value: unknown; dataTypeId?: string | null };

export const rank = <T>(order: "highest" | "lowest", entries: Score<T>[]) => {
  let first: { row: T; value: number; ties: number } | undefined;
  let unit: string | null | undefined;
  for (const { row, value, dataTypeId } of entries) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      continue;
    }
    if (first && dataTypeId !== unit) {
      return "mixed" as const;
    }
    unit = dataTypeId;
    if (
      !first ||
      (order === "highest" ? value > first.value : value < first.value)
    ) {
      first = { row, value, ties: 0 };
    } else if (value === first.value) {
      first.ties++;
    }
  }
  return first;
};

type Read = (query: QueryEntitiesRequest) => Promise<QueryEntitiesResponse>;
type Relation = Pick<LinkRank, "linkType" | "direction">;

// Bound work per relation. Never present a winner from an incomplete set of links.
export class RankingTooLarge extends Error {}

export const countConnections = async (
  read: Read,
  ids: EntityId[],
  { direction, linkType }: Relation,
  temporalAxes = lookupSnapshot(),
) => {
  const peers = new Map(ids.map((id) => [id, new Set<EntityId>()]));
  const incoming = direction === "incoming";
  const endpoint = incoming ? "rightEntity" : "leftEntity";
  let budget = 100;
  const pages = async (
    filter: Filter,
    visit: (entity: QueryEntitiesResponse["entities"][number]) => void,
  ) => {
    let cursor: QueryEntitiesResponse["cursor"];
    do {
      if (!budget--) {
        throw new RankingTooLarge();
      }
      const data = await read({
        filter,
        cursor,
        limit: 200,
        includeDrafts: false,
        includePermissions: false,
        temporalAxes,
      });
      for (const entity of data.entities) {
        visit(entity);
      }
      cursor = data.cursor;
    } while (cursor);
  };
  for (let index = 0; index < ids.length; index += 100) {
    const batch = ids.slice(index, index + 100);
    await pages(
      {
        all: [
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          { equal: [{ path: ["type", "baseUrl"] }, { parameter: linkType }] },
          {
            any: batch.map((id) => {
              const [webId, uuid] = splitEntityId(id);
              return {
                all: [
                  {
                    equal: [
                      { path: [endpoint, "webId"] },
                      { parameter: webId },
                    ],
                  },
                  {
                    equal: [{ path: [endpoint, "uuid"] }, { parameter: uuid }],
                  },
                ],
              };
            }),
          },
        ],
      },
      ({ linkData }) => {
        if (linkData) {
          const { leftEntityId: left, rightEntityId: right } = linkData;
          peers.get(incoming ? right : left)?.add(incoming ? left : right);
        }
      },
    );
  }

  // Reading a link does not imply permission to read both entities.
  const candidates = [
    ...new Set([...peers.values()].flatMap((set) => [...set])),
  ];
  const visible = new Set<EntityId>();
  for (let index = 0; index < candidates.length; index += 100) {
    await pages(
      {
        any: candidates
          .slice(index, index + 100)
          .map((entityId) =>
            generateEntityIdFilter({ entityId, includeArchived: false }),
          ),
      },
      ({ entityId }) => visible.add(entityId),
    );
  }
  return new Map(
    [...peers].map(([id, others]) => [
      id,
      [...others].filter((peer) => visible.has(peer)).length,
    ]),
  );
};

type Scan = {
  counts: ReturnType<typeof countConnections>;
  controller: AbortController;
  subscribers: number;
};

// One cache per set of rows. Highest and lowest share the same counts, but
// changing the filter or refreshing the view starts a new snapshot.
export const createConnectionScans = (
  read: (
    query: QueryEntitiesRequest,
    signal: AbortSignal,
  ) => Promise<QueryEntitiesResponse>,
  ids: EntityId[],
  snapshot: ReturnType<typeof lookupSnapshot>,
) => {
  const scans = new Map<string, Scan>();
  return (relation: Relation) => {
    const key = relation.direction + relation.linkType;
    let scan = scans.get(key);
    if (!scan) {
      const controller = new AbortController();
      const counts = countConnections(
        (query) => read(query, controller.signal),
        ids,
        relation,
        snapshot,
      );
      scan = { counts, controller, subscribers: 0 };
      scans.set(key, scan);
      void counts.catch(() => {
        if (scans.get(key) === scan) {
          scans.delete(key);
        }
      });
    }
    scan.subscribers++;
    return {
      counts: scan.counts,
      release: () => {
        if (--scan.subscribers === 0 && scans.get(key) === scan) {
          scans.delete(key);
          scan.controller.abort();
        }
      },
    };
  };
};
