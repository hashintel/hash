/**
 * @vitest-environment jsdom
 */
import { renderHook } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import {
  toPetrinautId,
  type AdHocScenarioState,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { createWrapper, emptySdcpn } from "./editor-test-harness";
import { useNameChangeEffects } from "./use-name-change-effects";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const sdcpn: SDCPN = {
  ...emptySdcpn,
  places: [place("place-queue", "Queue"), place("place-served", "Served")],
  transitions: [
    {
      id: "transition-serve",
      name: "Serve",
      inputArcs: [{ placeId: "place-queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "place-served", weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return input.Queue.length * parameters.service_rate;",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  parameters: [
    {
      id: "parameter-rate",
      name: "service_rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  metrics: [
    {
      id: "metric-backlog",
      name: "Backlog",
      code: "return state.places.Queue.count;",
    },
  ],
  constraints: [
    {
      id: "constraint-short",
      name: "ShortBacklog",
      expression: "Backlog < 10",
    },
  ],
};

/** The hook over `sdcpn`, with the root net open. */
const renderEffects = (adHocScenario: AdHocScenarioState | null = null) => {
  const { Wrapper } = createWrapper({ sdcpn, adHocScenario });
  const { result } = renderHook(useNameChangeEffects, { wrapper: Wrapper });
  return result.current;
};

const queue = {
  kind: "place" as const,
  id: toPetrinautId("place-queue"),
  name: "Queue",
};

describe("useNameChangeEffects", () => {
  test("counts the code a rename of a place would rewrite", () => {
    // The lambda of `Serve` and the metric `Backlog` read the place.
    expect(renderEffects()(queue, "Lobby")).toEqual({
      code: 2,
      unrewritten: [],
    });
  });

  test("counts the code that reads a parameter", () => {
    expect(
      renderEffects()(
        {
          kind: "parameter",
          id: toPetrinautId("parameter-rate"),
          name: "service_rate",
        },
        "rate",
      ),
    ).toEqual({ code: 1, unrewritten: [] });
  });

  test("counts the expressions of the inline scenario a run is set up with", () => {
    const adHocScenario: AdHocScenarioState = {
      variables: [],
      netParameters: [
        {
          parameterId: toPetrinautId("parameter-rate"),
          expression: "parameters.service_rate * 2",
          optimize: null,
        },
      ],
      places: {},
    };
    // The lambda of `Serve`, and the value the run gives the parameter.
    expect(
      renderEffects(adHocScenario)(
        {
          kind: "parameter",
          id: toPetrinautId("parameter-rate"),
          name: "service_rate",
        },
        "rate",
      ),
    ).toEqual({ code: 2, unrewritten: [] });
  });

  test("counts the expressions that read a metric", () => {
    expect(
      renderEffects()(
        {
          kind: "metric",
          id: toPetrinautId("metric-backlog"),
          name: "Backlog",
        },
        "Waiting",
      ),
    ).toEqual({ code: 1, unrewritten: [] });
  });

  test("has nothing to say of the name the entity has", () => {
    expect(renderEffects()(queue, "Queue")).toBeNull();
    // A draft the field would trim to the name it has is that name.
    expect(renderEffects()(queue, " Queue ")).toBeNull();
  });

  test("has nothing to say of a draft the entity cannot take", () => {
    expect(renderEffects()(queue, "waiting room")).toBeNull();
    expect(renderEffects()(queue, "Served")).toBeNull();
  });
});
