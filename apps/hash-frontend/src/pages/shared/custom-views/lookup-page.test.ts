import { describe, expect, it, vi } from "vitest";

import { loadLookupPage } from "./lookup-page";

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
  it("continues past 1,200 unrelated incoming links to the first matching endpoint", async () => {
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
    const result = await loadLookupPage(read, lookup, source);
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
