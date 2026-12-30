import { describe, expect, it, vi } from "vitest";

import { hasMorePages, loadLookupPage } from "./lookup-page";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type {
  HashEntity,
  QueryEntitiesRequest,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

const web = "ab97f115-83eb-434d-909b-287e98083c1a";
const id = (index: number) =>
  `${web}~34dfb200-483b-47c8-a1a0-${String(index).padStart(12, "0")}` as EntityId;
const source = id(0);
const row = (index: number) => ({ entityId: id(index) }) as HashEntity;
const lookup = {
  direction: "incoming" as const,
  typeBaseUrl: "https://example.com/types/entity-type/terminal/" as BaseUrl,
  columns: [],
};
const link = (index: number) =>
  ({
    linkData: { leftEntityId: id(index), rightEntityId: source },
  }) as HashEntity;
const mockQuery = () =>
  vi.fn<(request: QueryEntitiesRequest) => Promise<QueryEntitiesResponse>>();

describe("linked dashboard pagination", () => {
  it("keeps the same transaction and decision time across continuations", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [row(1)], cursor: ["next"] })
      .mockResolvedValueOnce({ entities: [row(2)] });
    const instances = { ...lookup, direction: "instances" as const };
    const first = await loadLookupPage(read, instances);
    await loadLookupPage(read, instances, undefined, undefined, first);
    const snapshot = first.snapshot;
    expect(snapshot.pinned.timestamp).toBeTruthy();
    expect(snapshot.variable.interval.end).toEqual({
      kind: "inclusive",
      limit: snapshot.pinned.timestamp,
    });
    expect(read.mock.calls.map(([request]) => request.temporalAxes)).toEqual([
      snapshot,
      snapshot,
    ]);
  });

  it("summarizes count-only directories without reading entities", async () => {
    const read = mockQuery();
    const count = vi.fn().mockResolvedValue(720);
    const result = await loadLookupPage(
      read,
      { ...lookup, direction: "instances" },
      undefined,
      undefined,
      undefined,
      { only: true, count },
    );
    expect(result.total).toBe(720);
    expect(read).not.toHaveBeenCalled();
    expect(count).toHaveBeenCalledOnce();
  });

  it("counts authorized linked endpoints once across link pages", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [link(1)], cursor: ["more"] })
      .mockResolvedValueOnce({ entities: [link(1), link(2)] });
    const count = vi.fn().mockResolvedValue(1);
    const result = await loadLookupPage(
      read,
      lookup,
      source,
      undefined,
      undefined,
      { only: true, count },
    );
    expect(result.total).toBe(2);
    expect(count).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(count.mock.calls[1])).not.toContain(
      id(1).split("~")[1]!,
    );
    expect(count.mock.calls.map(([, snapshot]) => snapshot)).toEqual([
      result.snapshot,
      result.snapshot,
    ]);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("keeps a fixed total and snapshot when loading a directory table beside a count", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [row(1)], cursor: ["next"] })
      .mockResolvedValueOnce({ entities: [row(2)] });
    const instances = { ...lookup, direction: "instances" as const };
    const count = vi.fn().mockResolvedValue(2);
    const summary = { only: false, count };
    const first = await loadLookupPage(
      read,
      instances,
      undefined,
      undefined,
      undefined,
      summary,
    );
    expect(first.total).toBe(2);
    expect(count).toHaveBeenCalledWith(
      read.mock.calls[0]![0].filter,
      first.snapshot,
    );
    const next = await loadLookupPage(
      read,
      instances,
      undefined,
      undefined,
      first,
      summary,
    );
    expect(count).toHaveBeenCalledOnce();
    expect(next.total).toBe(2);
    expect(next.entities).toHaveLength(2);
  });

  it("resumes distinct linked counts after the request budget without re-counting old destinations", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [link(1)], cursor: [1] })
      .mockResolvedValueOnce({ entities: [link(2)], cursor: [2] })
      .mockResolvedValueOnce({ entities: [link(3)], cursor: [3] })
      .mockResolvedValueOnce({ entities: [link(1), link(4)] });
    const count = vi.fn().mockResolvedValue(1);
    const summary = { only: true, count };
    const first = await loadLookupPage(
      read,
      lookup,
      source,
      undefined,
      undefined,
      summary,
    );
    expect(first.total).toBe(3);
    expect(first.cursor).toEqual([3]);
    const last = await loadLookupPage(
      read,
      lookup,
      source,
      undefined,
      first,
      summary,
    );
    expect(last.total).toBe(4);
    expect(last.cursor).toBeUndefined();
    expect(JSON.stringify(count.mock.calls[3])).not.toContain(
      id(1).split("~")[1]!,
    );
    expect(
      count.mock.calls.every(([, snapshot]) => snapshot === first.snapshot),
    ).toBe(true);
    expect(
      read.mock.calls.every(
        ([request]) => request.temporalAxes === first.snapshot,
      ),
    ).toBe(true);
  });

  it("pauses and resumes across 1,200 unrelated incoming links without losing matches", async () => {
    const read = mockQuery();
    for (let page = 0; page < 6; page++) {
      read.mockResolvedValueOnce({
        entities: Array.from({ length: 200 }, (_, i) =>
          link(1 + i + page * 200),
        ),
        cursor: [page + 1],
      });
      read.mockResolvedValueOnce({ entities: [] });
    }
    read
      .mockResolvedValueOnce({ entities: [link(1201)] })
      .mockResolvedValueOnce({ entities: [row(1201)] });
    const first = await loadLookupPage(read, lookup, source);
    expect(read).toHaveBeenCalledTimes(6);
    expect(first).toMatchObject({ entities: [], cursor: [3] });
    const second = await loadLookupPage(read, lookup, source, undefined, first);
    expect(read).toHaveBeenCalledTimes(12);
    expect(second).toMatchObject({ entities: [], cursor: [6] });
    const result = await loadLookupPage(
      read,
      lookup,
      source,
      undefined,
      second,
    );
    expect(result.entities).toEqual([row(1201)]);
    expect(result.cursor).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(14);
    for (let index = 0; index < 7; index++) {
      const request = read.mock.calls[index * 2]![0];
      expect(request).toMatchObject({
        limit: 200,
        includeDrafts: false,
        cursor: index === 0 ? undefined : [index],
      });
      const filter = read.mock.calls[index * 2 + 1]![0].filter;
      const endpoints = "all" in filter ? filter.all[2] : undefined;
      expect(endpoints && "any" in endpoints ? endpoints.any : []).toHaveLength(
        index === 6 ? 1 : 200,
      );
    }
  });
  it("can pause between the last link page and its authorized endpoints", async () => {
    const read = mockQuery().mockResolvedValue({
      entities: [],
      cursor: ["more"],
    });
    for (let index = 0; index < 5; index++) {
      read.mockResolvedValueOnce({ entities: [], cursor: [index] });
    }
    read
      .mockResolvedValueOnce({ entities: [link(1)] })
      .mockResolvedValueOnce({ entities: [row(1)] });
    const first = await loadLookupPage(read, lookup, source);
    expect(read).toHaveBeenCalledTimes(6);
    expect(first.cursor).toBeUndefined();
    expect(first.pendingEndpoints?.ids).toEqual([id(1)]);
    const last = await loadLookupPage(read, lookup, source, undefined, first);
    expect(last.entities).toEqual([row(1)]);
    expect(last.pendingEndpoints).toBeUndefined();
    expect(last.cursor).toBeUndefined();
  });
  it("limits endpoint reads and resumes with the same filter and separate link cursor", async () => {
    const read = mockQuery().mockResolvedValueOnce({
      entities: [link(1), link(2)],
      cursor: ["links"],
    });
    for (let index = 1; index <= 5; index++) {
      read.mockResolvedValueOnce({
        entities: index === 1 ? [row(1)] : [],
        cursor: [index],
      });
    }
    read.mockResolvedValueOnce({ entities: [row(2)] });
    const first = await loadLookupPage(read, lookup, source);
    expect(read).toHaveBeenCalledTimes(6);
    expect(first.cursor).toEqual(["links"]);
    expect(first.pendingEndpoints?.cursor).toEqual([5]);
    const next = await loadLookupPage(read, lookup, source, undefined, first);
    expect(read.mock.calls[6]![0]).toMatchObject({
      filter: read.mock.calls[1]![0].filter,
      cursor: [5],
    });
    expect(next.entities).toEqual([row(1), row(2)]);
    expect(next.cursor).toEqual(["links"]);
    expect(next.pendingEndpoints).toBeUndefined();
  });
  it("keeps the link cursor separate from endpoint pages and counts repeat destinations only once", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({
        entities: [link(1), link(2)],
        cursor: ["next links"],
      })
      .mockResolvedValueOnce({ entities: [row(1)], cursor: ["next rows"] })
      .mockResolvedValueOnce({ entities: [row(2)] })
      .mockResolvedValueOnce({ entities: [link(1)], cursor: ["more links"] })
      .mockResolvedValueOnce({ entities: [link(3)] })
      .mockResolvedValueOnce({ entities: [row(3)] });
    const first = await loadLookupPage(read, lookup, source);
    expect(first.cursor).toEqual(["next links"]);
    expect(first.entities).toEqual([row(1), row(2)]);
    const last = await loadLookupPage(read, lookup, source, undefined, first);
    expect(last.cursor).toBeUndefined();
    expect(last.entities).toEqual([row(1), row(2), row(3)]);
    expect(read.mock.calls.map(([request]) => request.cursor)).toEqual([
      undefined,
      undefined,
      ["next rows"],
      ["next links"],
      ["more links"],
      undefined,
    ]);
  });
  it("propagates a failed continuation instead of reporting an empty or final result", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [], cursor: ["next"] })
      .mockRejectedValueOnce(new Error("offline"));
    await expect(loadLookupPage(read, lookup, source)).rejects.toThrow(
      "offline",
    );
  });
});

describe("lookups through another type", () => {
  const middleType =
    "https://example.com/types/entity-type/shipment-item/" as BaseUrl;
  const through = {
    ...lookup,
    direction: "outgoing" as const,
    through: { typeBaseUrl: middleType, direction: "outgoing" as const },
  };
  const connect = (left: number, right: number) =>
    ({
      linkData: { leftEntityId: id(left), rightEntityId: id(right) },
    }) as HashEntity;
  const uuidOf = (index: number) => id(index).split("~")[1]!;

  it("follows links only from middle entities that the viewer can read", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [connect(0, 1), connect(0, 2)] })
      .mockResolvedValueOnce({ entities: [row(1)] })
      .mockResolvedValueOnce({ entities: [connect(1, 10), connect(2, 20)] })
      .mockResolvedValueOnce({ entities: [row(10)] });
    const result = await loadLookupPage(read, through, source);
    expect(result.entities).toEqual([row(10)]);
    expect(hasMorePages(result)).toBe(false);
    const filters = read.mock.calls.map(([{ filter }]) =>
      JSON.stringify(filter),
    );
    expect(filters).toHaveLength(4);
    expect(filters[1]).toContain(middleType);
    expect(filters[2]).toContain(uuidOf(1));
    expect(filters[2]).not.toContain(uuidOf(2));
    expect(filters[3]).toContain(through.typeBaseUrl);
    expect(filters[3]).not.toContain(uuidOf(20));
  });

  it("follows an incoming second link and leaves out the starting entity", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [connect(0, 1)] })
      .mockResolvedValueOnce({ entities: [row(1)] })
      .mockResolvedValueOnce({ entities: [connect(0, 1), connect(10, 1)] })
      .mockResolvedValueOnce({ entities: [row(10)] });
    const siblings = {
      ...through,
      through: { typeBaseUrl: middleType, direction: "incoming" as const },
    };
    const result = await loadLookupPage(read, siblings, source);
    expect(result.entities).toEqual([row(10)]);
    expect(JSON.stringify(read.mock.calls[3]![0].filter)).not.toContain(
      uuidOf(0),
    );
  });

  it("stops when no middle entity is readable", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [connect(0, 1)] })
      .mockResolvedValueOnce({ entities: [] });
    const result = await loadLookupPage(read, through, source);
    expect(result.entities).toEqual([]);
    expect(hasMorePages(result)).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("lists a result reached through two middle entities once across pages", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [connect(0, 1)], cursor: ["first"] })
      .mockResolvedValueOnce({ entities: [row(1)] })
      .mockResolvedValueOnce({ entities: [connect(1, 10)], cursor: ["second"] })
      .mockResolvedValueOnce({ entities: [row(10)] })
      .mockResolvedValueOnce({ entities: [connect(1, 11)] })
      .mockResolvedValueOnce({ entities: [row(11)] })
      .mockResolvedValueOnce({ entities: [connect(0, 2)] })
      .mockResolvedValueOnce({ entities: [row(2)] })
      .mockResolvedValueOnce({ entities: [connect(2, 10), connect(2, 12)] })
      .mockResolvedValueOnce({ entities: [row(12)] });
    let page = await loadLookupPage(read, through, source);
    for (let loads = 1; loads < 3; loads++) {
      expect(hasMorePages(page)).toBe(true);
      page = await loadLookupPage(read, through, source, undefined, page);
    }
    expect(page.entities).toEqual([row(10), row(11), row(12)]);
    expect(hasMorePages(page)).toBe(false);
    expect(read.mock.calls.map(([request]) => request.cursor)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      ["second"],
      undefined,
      ["first"],
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("resumes a count after the request budget without counting a result twice", async () => {
    const read = mockQuery()
      .mockResolvedValueOnce({ entities: [connect(0, 1)], cursor: ["more"] })
      .mockResolvedValueOnce({ entities: [row(1)] })
      .mockResolvedValueOnce({ entities: [connect(1, 10)] })
      .mockResolvedValueOnce({ entities: [connect(0, 2)] })
      .mockResolvedValueOnce({ entities: [row(2)] })
      .mockResolvedValueOnce({ entities: [connect(2, 10), connect(2, 11)] });
    const count = vi.fn().mockResolvedValue(1);
    const summary = { only: true, count };
    const first = await loadLookupPage(
      read,
      through,
      source,
      undefined,
      undefined,
      summary,
    );
    expect(first.total).toBe(1);
    expect(hasMorePages(first)).toBe(true);
    const last = await loadLookupPage(
      read,
      through,
      source,
      undefined,
      first,
      summary,
    );
    expect(last.total).toBe(2);
    expect(hasMorePages(last)).toBe(false);
    expect(JSON.stringify(count.mock.calls[1])).not.toContain(uuidOf(10));
  });
});
