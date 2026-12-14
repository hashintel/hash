import { describe, expect, test } from "vitest";

import { sharedEntityIds } from "./shared-entity-ids";

import type { Component, SDCPN } from "../types/sdcpn";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const type = (id: string, name: string, elementIds: string[]) => ({
  id,
  name,
  iconSlug: "circle",
  displayColor: "#1E90FF",
  elements: elementIds.map((elementId, index) => ({
    id: elementId,
    name: `${name.toLowerCase()}_${index}`,
    type: "real" as const,
  })),
});

const net = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const component = (id: string, name: string): Component => ({
  ...net,
  id,
  name,
});

const refusals = (sdcpn: SDCPN): string[] =>
  [...sharedEntityIds(sdcpn).values()].map(({ refusal }) => refusal);

describe("sharedEntityIds", () => {
  test("is empty where every id names one object", () => {
    const sdcpn: SDCPN = {
      ...net,
      places: [place("a", "Queue"), place("b", "Done")],
      types: [type("t", "Customer", ["x", "y"]), type("u", "Order", ["x"])],
      components: [{ ...component("c", "Stage"), places: [place("d", "In")] }],
      fusions: [{ id: "f", members: [] }],
    };

    expect(sharedEntityIds(sdcpn).size).toBe(0);
  });

  test("counts the objects of every net and kind that have one id", () => {
    const sdcpn: SDCPN = {
      ...net,
      places: [place("a", "Queue")],
      metrics: [{ id: "a", name: "Throughput", code: "return 1;" }],
      components: [
        {
          ...component("a", "Stage"),
          places: [place("a", "In")],
          fusions: [{ id: "a", members: [] }],
        },
      ],
    };

    expect([...sharedEntityIds(sdcpn).values()]).toEqual([
      {
        holders: 5,
        refusal:
          "The ID `a` would name place `Queue` of the net, metric `Throughput` of the net, place `In` of component Stage, component `Stage` of the document and a fusion of component Stage. Every object of a document has its own ID.",
      },
    ]);
  });

  test("reads the attributes of each token type on their own, and those of two types under one id together", () => {
    expect(
      refusals({
        ...net,
        types: [type("t", "Customer", ["x", "x"]), type("u", "Order", ["x"])],
      }),
    ).toEqual([
      "The ID `x` would name dimension `customer_0` of token type Customer and dimension `customer_1` of token type Customer. Every dimension of a token type has its own ID.",
    ]);

    const underOneId = sharedEntityIds({
      ...net,
      types: [type("t", "Customer", ["x"]), type("t", "Order", ["x"])],
    });
    // The two types under their id, and the two attributes under theirs.
    expect([...underOneId.values()].map(({ holders }) => holders)).toEqual([
      2, 2,
    ]);
  });
});
