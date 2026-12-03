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
      id: "baseline",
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
    expect(resolveNavigatedId(definition.scenarios, "baseline")).toBe(
      "baseline",
    );
    expect(resolveNavigatedId(definition.scenarios, "Baseline")).toBeNull();
    expect(resolveNavigatedId(definition.scenarios, "missing")).toBeNull();
    expect(resolveNavigatedId(undefined, "baseline")).toBeNull();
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
    const resource = { type: "scenario", id: "baseline" } as const;

    expect(resolve({ simulateResource: resource }).simulateResource).toBe(
      resource,
    );
    expect(
      resolve({ simulateResource: { type: "scenario", id: "Baseline" } })
        .simulateResource,
    ).toBeNull();
    expect(
      resolve({ simulateResource: { type: "metric", id: "throughput" } })
        .simulateResource,
    ).toBeNull();
  });

  it("names a scenario or a metric whose id changed in place by its new id", () => {
    const renamed = {
      scenario: new Map([["morning", "baseline"]]),
      metric: new Map([["morning", "throughput"]]),
    };
    const resolveRenamed = (
      simulateResource: Parameters<
        typeof resolveNavigatedItems
      >[0]["simulateResource"],
    ) =>
      resolveNavigatedItems(
        { simulateResource, selection: [] },
        { ...definition, metrics: [{ id: "throughput", code: "return 1;" }] },
        getItemType,
        renamed,
      ).simulateResource;

    expect(resolveRenamed({ type: "scenario", id: "morning" })).toEqual({
      type: "scenario",
      id: "baseline",
    });
    expect(resolveRenamed({ type: "metric", id: "morning" })).toEqual({
      type: "metric",
      id: "throughput",
    });
    // An id the document holds is read as written, and one that changed to
    // an id the document lacks names nothing.
    const held = { type: "scenario", id: "baseline" } as const;
    expect(resolveRenamed(held)).toBe(held);
    expect(
      resolveNavigatedItems(
        { simulateResource: { type: "scenario", id: "night" }, selection: [] },
        definition,
        getItemType,
        { scenario: new Map([["night", "evening"]]), metric: new Map() },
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
