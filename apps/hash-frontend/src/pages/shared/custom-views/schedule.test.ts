import { describe, expect, it, vi } from "vitest";

import {
  compareWithSchedule,
  latestDate,
  loadFirstValues,
  scheduleStatus,
} from "./schedule";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type {
  HashEntity,
  QueryEntitiesResponse,
} from "@local/hash-graph-sdk/entity";

const webId = "ab97f115-83eb-434d-909b-287e98083c1a";
const idFor = (index: number) =>
  `${webId}~00000000-0000-4000-8000-${String(index).padStart(12, "0")}` as EntityId;
const due = "https://example.com/@air/types/property-type/due/" as BaseUrl;

const edition = (entityId: EntityId, recorded: string, value?: string) =>
  ({
    entityId,
    properties: value ? { [due]: value } : {},
    metadata: {
      temporalVersioning: {
        decisionTime: { start: { kind: "inclusive", limit: recorded } },
      },
    },
  }) as unknown as HashEntity;
const page = (entities: HashEntity[], cursor?: unknown) =>
  ({ entities, cursor }) as QueryEntitiesResponse;

describe("compareWithSchedule", () => {
  it.each([
    ["2026-12-31", "2026-12-28", "late", "3 days late"],
    ["2026-12-30", "2026-12-31", "early", "1 day early"],
    ["2026-12-28", "2026-12-28", "onSchedule", "On schedule"],
    ["2026-12-28T15:00:00Z", "2026-12-28T08:00:00Z", "late", "7 hours late"],
    [
      "2026-12-28T08:01:00+01:00",
      "2026-12-28T07:02:00Z",
      "early",
      "1 minute early",
    ],
    [
      "2026-12-28T08:00:00+01:00",
      "2026-12-28T07:00:00Z",
      "onSchedule",
      "On schedule",
    ],
  ])("compares %s with %s", (actual, expected, kind, label) => {
    expect(compareWithSchedule(actual, expected, true)).toMatchObject({
      kind,
      label,
    });
  });

  it.each([
    ["2026-12-31T08:00:00Z", "2026-12-28"],
    ["Thursday", "Monday"],
    ["2026-12-31", undefined],
    [undefined, "2026-12-28"],
  ])("does not compare %s with %s", (actual, expected) => {
    expect(compareWithSchedule(actual, expected, true)).toBeUndefined();
  });

  it("says which date it compared with, unless they are equal", () => {
    const note = (actual: string, sameProperty: boolean) =>
      compareWithSchedule(actual, "2026-12-28", sameProperty)?.note;
    expect(note("2026-12-31", true)).toBe("was 2026-12-28");
    expect(note("2026-12-31", false)).toBe("expected 2026-12-28");
    expect(note("2026-12-28", true)).toBeUndefined();
  });
});

describe("scheduleStatus", () => {
  const [plan, actual] = ["plan", "actual"].map(
    (name) =>
      `https://example.com/@air/types/property-type/${name}/` as BaseUrl,
  ) as [BaseUrl, BaseUrl];
  const schedules = {
    [plan]: { property: plan },
    [actual]: { property: plan },
  };
  const statuses = (
    values: { first: string; plan: string; actual?: string },
    now = new Date(2026, 11, 30, 12),
  ) =>
    [plan, actual].map((field) =>
      scheduleStatus(
        field,
        schedules,
        {
          current: (property) =>
            property === plan ? values.plan : values.actual,
          planned: () => values.plan,
          first: () => values.first,
        },
        now,
      ),
    );

  it("counts up to today when the plan has passed with no actual date", () => {
    expect(statuses({ first: "2026-12-28", plan: "2026-12-28" })).toEqual([
      undefined,
      {
        kind: "late",
        label: "2 days late",
        note: "expected 2026-12-28",
        unrecorded: true,
      },
    ]);
  });

  it("does not count the planned day itself, or a day before it", () => {
    for (const day of ["2026-12-30", "2026-12-31"]) {
      expect(statuses({ first: day, plan: day })).toEqual([
        { kind: "onSchedule", label: "On schedule" },
        undefined,
      ]);
    }
  });

  it("waits for a moved plan to pass, then counts from the first plan", () => {
    const moved = { first: "2026-12-28", plan: "2026-12-31" };
    expect(statuses(moved).map((status) => status?.label)).toEqual([
      "3 days late",
      undefined,
    ]);
    expect(
      statuses(moved, new Date(2027, 0, 2, 12)).map((status) => status?.label),
    ).toEqual(["3 days late", "5 days late"]);
  });

  it("ignores today once an actual date is recorded", () => {
    const day = "2026-12-28";
    const onSchedule = { kind: "onSchedule", label: "On schedule" };
    expect(statuses({ first: day, plan: day, actual: day })).toEqual([
      onSchedule,
      onSchedule,
    ]);
  });
});

describe("latestDate", () => {
  it("ignores missing values", () => {
    expect(latestDate(["2026-12-28", undefined, "2026-12-30"])).toBe(
      "2026-12-30",
    );
    expect(latestDate([undefined])).toBeUndefined();
  });
});

describe("loadFirstValues", () => {
  it("keeps the earliest recorded value, whatever order editions arrive in", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(
        page(
          [
            edition(idFor(1), "2026-12-03T00:00:00Z", "2026-12-30"),
            edition(idFor(2), "2026-12-01T00:00:00Z", "2026-12-25"),
          ],
          ["next"],
        ),
      )
      .mockResolvedValueOnce(
        page([
          edition(idFor(1), "2026-12-02T00:00:00Z", "2026-12-28"),
          edition(idFor(1), "2026-12-01T00:00:00Z"),
        ]),
      );
    const values = await loadFirstValues(read, [idFor(1), idFor(2)], [due]);
    expect(values.get(idFor(1))?.get(due)).toBe("2026-12-28");
    expect(values.get(idFor(2))?.get(due)).toBe("2026-12-25");
    expect(read.mock.calls[1]?.[0]).toMatchObject({ cursor: ["next"] });
  });

  it("asks for entities in groups", async () => {
    const read = vi.fn().mockResolvedValue(page([]));
    await loadFirstValues(
      read,
      Array.from({ length: 51 }, (_, index) => idFor(index)),
      [due],
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("fails if the history cannot be read in full", async () => {
    const read = vi.fn().mockResolvedValue(page([], ["next"]));
    await expect(loadFirstValues(read, [idFor(1)], [due])).rejects.toThrow(
      "too many editions",
    );
  });
});
