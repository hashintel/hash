import { splitEntityId } from "@blockprotocol/type-system";
import {
  currentTimeInstantTemporalAxes,
  generateEntityIdFilter,
} from "@local/hash-isomorphic-utils/graph-queries";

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

// Bound work per card. Never present a winner from an incomplete set of links.
export class RankingTooLarge extends Error {}

export const countConnections = async (
  read: Read,
  ids: EntityId[],
  { direction, linkType }: Pick<LinkRank, "linkType" | "direction">,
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
        temporalAxes: currentTimeInstantTemporalAxes,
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
