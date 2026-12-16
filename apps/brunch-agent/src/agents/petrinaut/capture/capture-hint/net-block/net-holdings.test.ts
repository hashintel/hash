import { describe, expect, test } from "vitest";

import { readNetHoldings } from "./net-holdings.ts";

import type { NetStructure } from "@hashintel/brunch-agent";

const parameter = (name: string, defaultValue: string) => ({
  id: `p-${name}`,
  name,
  type: "real" as const,
  defaultValue,
});

describe("readNetHoldings", () => {
  test("holds the value of a parameter only an override of a read parameter reads", () => {
    const net: NetStructure = {
      places: [],
      types: [],
      differentialEquations: [],
      parameters: [
        parameter("base_level", "5.4"),
        parameter("active_level", "0"),
      ],
      transitions: [
        {
          id: "t1",
          name: "Stop",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "return input.Level[0].level >= parameters.active_level;",
          transitionKernelCode: "return {};",
        },
      ],
      scenarios: [
        {
          id: "s1",
          name: "Baseline",
          scenarioParameters: [],
          parameterOverrides: { "p-active_level": "parameters.base_level" },
          initialState: { type: "per_place", content: {} },
        },
      ],
    };
    const holdings = readNetHoldings(net);
    expect(holdings.numbers).toContain(5.4);
    expect(holdings.idleNumbers).toEqual([]);
    expect(holdings.idleParameters).toEqual([]);
  });
});
