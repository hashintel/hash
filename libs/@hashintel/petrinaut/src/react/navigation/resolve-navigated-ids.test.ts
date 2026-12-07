import { describe, expect, it } from "vitest";

import { ARC_ID_PREFIX, generateArcId } from "@hashintel/petrinaut-core";

import {
  resolveNavigatedId,
  resolveNavigatedItems,
} from "./resolve-navigated-ids";

const placeId = "Queue";
const arcId = generateArcId({
  inputId: `place:${placeId}`,
  outputId: "Serve",
});

// Like the editor's, it reads every generated arc id as an arc.
const getItemType = (id: string) =>
  id === placeId ? "place" : id.startsWith(ARC_ID_PREFIX) ? "arc" : null;

const definition = {
  scenarios: [
    {
      id: "Baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place" as const, content: {} },
    },
  ],
  metrics: [],
};

const resolve = (
  location: Partial<Parameters<typeof resolveNavigatedItems>[0]>,
) =>
  resolveNavigatedItems(
    { simulateResource: null, selection: [], ...location },
    definition,
    getItemType,
  );

describe("resolveNavigatedId", () => {
  it("reads an id as written: one in another form names no item", () => {
    expect(resolveNavigatedId(definition.scenarios, "Baseline")).toBe(
      "Baseline",
    );
    expect(resolveNavigatedId(definition.scenarios, "baseline")).toBeNull();
    expect(resolveNavigatedId(definition.scenarios, "Missing")).toBeNull();
    expect(resolveNavigatedId(undefined, "Baseline")).toBeNull();
  });
});

describe("resolveNavigatedItems", () => {
  it("keeps place and arc ids as written, and drops items the net lacks", () => {
    expect(
      resolve({
        selection: [
          { type: "place", id: placeId },
          { type: "arc", id: arcId },
          { type: "transition", id: placeId },
          { type: "place", id: "queue" },
        ],
      }).selection,
    ).toEqual([
      { type: "place", id: placeId },
      { type: "arc", id: arcId },
    ]);
  });

  it("keeps an item the net holds by identity", () => {
    const item = { type: "place", id: placeId } as const;

    expect(
      resolve({ selection: [item, { type: "place", id: "missing" }] })
        .selection[0],
    ).toBe(item);
  });

  it("keeps a selection whose items the net all holds by identity", () => {
    const selection = [{ type: "place", id: placeId } as const];

    expect(resolve({ selection }).selection).toBe(selection);
  });

  it("keeps the scenario resource by identity and drops a missing metric", () => {
    const resource = { type: "scenario", id: "Baseline" } as const;

    expect(resolve({ simulateResource: resource }).simulateResource).toBe(
      resource,
    );
    expect(
      resolve({ simulateResource: { type: "scenario", id: "baseline" } })
        .simulateResource,
    ).toBeNull();
    expect(
      resolve({ simulateResource: { type: "metric", id: "Throughput" } })
        .simulateResource,
    ).toBeNull();
  });

  it("names a scenario or a metric whose id changed in place by its new id", () => {
    const renamed = {
      scenario: new Map([["Morning", "Baseline"]]),
      metric: new Map([["Morning", "Throughput"]]),
    };
    const resolveRenamed = (
      simulateResource: Parameters<
        typeof resolveNavigatedItems
      >[0]["simulateResource"],
    ) =>
      resolveNavigatedItems(
        { simulateResource, selection: [] },
        { ...definition, metrics: [{ id: "Throughput", code: "return 1;" }] },
        getItemType,
        renamed,
      ).simulateResource;

    expect(resolveRenamed({ type: "scenario", id: "Morning" })).toEqual({
      type: "scenario",
      id: "Baseline",
    });
    expect(resolveRenamed({ type: "metric", id: "Morning" })).toEqual({
      type: "metric",
      id: "Throughput",
    });
    // An id the document holds is read as written, and one that changed to
    // an id the document lacks names nothing.
    const held = { type: "scenario", id: "Baseline" } as const;
    expect(resolveRenamed(held)).toBe(held);
    expect(
      resolveNavigatedItems(
        { simulateResource: { type: "scenario", id: "Night" }, selection: [] },
        definition,
        getItemType,
        { scenario: new Map([["Night", "Evening"]]), metric: new Map() },
      ).simulateResource,
    ).toBeNull();
  });

  it("keeps an experiment resource, which is not part of the document", () => {
    const resource = { type: "experiment", id: "experiment-1" } as const;

    expect(resolve({ simulateResource: resource }).simulateResource).toBe(
      resource,
    );
  });
});
