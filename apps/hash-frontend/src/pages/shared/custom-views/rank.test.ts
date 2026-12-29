import { describe, expect, it, vi } from "vitest";

import { lookupSnapshot } from "./lookup-page";
import { layoutSchema } from "./model";
import { countConnections, createConnectionScans, rank } from "./rank";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type {
  HashEntity,
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

const linkType =
  "https://example.com/types/entity-type/employed-by/" as BaseUrl;
const id = (i: number) =>
  `ab97f115-83eb-434d-909b-287e98083c1a~34dfb200-483b-47c8-a1a0-${String(i).padStart(12, "0")}` as EntityId;
const link = (left: number, right: number) =>
  ({
    linkData: { leftEntityId: id(left), rightEntityId: id(right) },
  }) as HashEntity;
const row = (i: number) => ({ entityId: id(i) }) as HashEntity;

describe("ranked view metrics", () => {
  it("returns the winning entity, includes zero, and reports ties without treating missing data as zero", () => {
    const entries = [
      { row: "Unknown", value: undefined },
      { row: "Closed", value: 0 },
      { row: "North", value: 42 },
      { row: "South", value: 42 },
    ];
    expect(rank("highest", entries)).toEqual({
      row: "North",
      value: 42,
      ties: 1,
    });
    expect(rank("lowest", entries)).toEqual({
      row: "Closed",
      value: 0,
      ties: 0,
    });
    expect(rank("highest", [{ row: "x", value: NaN }])).toBeUndefined();
    expect(
      rank("lowest", [
        { row: "x", value: 12, dataTypeId: "ft" },
        { row: "y", value: 5, dataTypeId: "m" },
      ]),
    ).toBe("mixed");
  });

  it.each(["incoming", "outgoing"] as const)(
    "counts distinct readable %s neighbors across link and endpoint pages",
    async (direction) => {
      const edge = (i: number) =>
        direction === "incoming" ? link(i, 1) : link(1, i);
      const read = vi
        .fn<(request: QueryEntitiesRequest) => Promise<QueryEntitiesResponse>>()
        .mockResolvedValueOnce({
          entities: [edge(3), edge(4)],
          cursor: ["links"],
        })
        .mockResolvedValueOnce({ entities: [edge(3), edge(5)] })
        .mockResolvedValueOnce({ entities: [row(3)], cursor: ["people"] })
        .mockResolvedValueOnce({ entities: [row(5)] });
      const snapshot = lookupSnapshot();
      const result = await countConnections(
        read,
        [id(1), id(2)],
        {
          direction,
          linkType,
        },
        snapshot,
      );
      expect(
        read.mock.calls.every(([query]) => query.temporalAxes === snapshot),
      ).toBe(true);
      expect(result).toEqual(
        new Map([
          [id(1), 2],
          [id(2), 0],
        ]),
      );
      expect(read.mock.calls[1]?.[0].cursor).toEqual(["links"]);
      expect(read.mock.calls[3]?.[0].cursor).toEqual(["people"]);
      expect(JSON.stringify(read.mock.calls[0]?.[0].filter)).toContain(
        direction === "incoming" ? "rightEntity" : "leftEntity",
      );
      expect(JSON.stringify(read.mock.calls[0]?.[0].filter)).toContain(
        linkType,
      );
      expect(read.mock.calls.every(([query]) => !query.includeDrafts)).toBe(
        true,
      );
    },
  );

  it("shares a full scan between cards and cancels only when the last card leaves", async () => {
    const read = vi
      .fn<
        (
          request: QueryEntitiesRequest,
          signal: AbortSignal,
        ) => Promise<QueryEntitiesResponse>
      >()
      .mockResolvedValueOnce({ entities: [link(1, 2)] })
      .mockResolvedValueOnce({ entities: [row(2)] });
    const relation = { direction: "outgoing", linkType } as const;
    const connections = createConnectionScans(read, [id(1)], lookupSnapshot());
    const most = connections(relation);
    const least = connections(relation);
    expect(most.counts).toBe(least.counts);
    const signal = read.mock.calls[0]![1];
    most.release();
    expect(signal.aborted).toBe(false);
    expect(await least.counts).toEqual(new Map([[id(1), 1]]));
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]![1]).toBe(signal);
    least.release();
    expect(signal.aborted).toBe(true);
  });

  it("evicts failed scans and isolates directions and refreshes", async () => {
    const read = vi
      .fn<
        (
          request: QueryEntitiesRequest,
          signal: AbortSignal,
        ) => Promise<QueryEntitiesResponse>
      >()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ entities: [] });
    const relation = { direction: "incoming", linkType } as const;
    const connections = createConnectionScans(read, [id(1)], lookupSnapshot());
    const first = connections(relation);
    await expect(first.counts).rejects.toThrow("offline");
    const retry = connections(relation);
    first.release();
    const other = connections({ ...relation, direction: "outgoing" });
    const fresh = createConnectionScans(
      read,
      [id(1)],
      lookupSnapshot(),
    )(relation);
    await Promise.all([retry.counts, other.counts, fresh.counts]);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[1]![1].aborted).toBe(false);
    retry.release();
    other.release();
    fresh.release();
  });

  it("persists a ranking without a table and rejects incomplete criteria", () => {
    const lookup = {
      typeBaseUrl: linkType,
      direction: "instances",
      columns: [],
      showTable: false,
    };
    const valid = {
      fields: [],
      lookup: {
        ...lookup,
        metrics: [{ operation: "highest", linkType, direction: "incoming" }],
      },
    };
    expect(layoutSchema.parse(valid)).toEqual(valid);
    expect(
      layoutSchema.safeParse({
        fields: [],
        lookup: { ...lookup, metrics: [{ operation: "highest", linkType }] },
      }).success,
    ).toBe(false);
  });
});
