/**
 * @vitest-environment jsdom
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  analyzeExpression,
  DEFAULT_PETRINAUT_EXTENSIONS,
  evaluateExpression,
  valuesOfModel,
  type ExpressionModel,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../react/simulation/context";
import { useNetExpressionModel } from "./use-net-expression-model";

import type { SDCPNContextValue } from "../../react/document/sdcpn-context";
import type { SimulationContextValue } from "../../react/simulation/context";
import type { ReactNode } from "react";

afterEach(cleanup);

/** A queue served at `rate`, open while `open` holds. */
const document: SDCPNContextValue = {
  petriNetId: "test-net",
  petriNetDefinition: {
    places: [
      {
        id: "queue",
        name: "Queue",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [
      { id: "rate", name: "rate", type: "real", defaultValue: "1" },
      { id: "open", name: "open", type: "boolean", defaultValue: "false" },
    ],
  },
  readonly: false,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType: () => null,
};

/** The model the hook gives for a marking of ten tokens and these parameter values. */
const modelWith = (
  parameterValues: SimulationContextValue["parameterValues"],
): ExpressionModel => {
  const simulation: SimulationContextValue = {
    ...DEFAULT_SIMULATION_CONTEXT,
    initialMarking: { queue: 10 },
    parameterValues,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SDCPNContext value={document}>
      <SimulationContext value={simulation}>{children}</SimulationContext>
    </SDCPNContext>
  );
  return renderHook(() => useNetExpressionModel(), { wrapper }).result.current;
};

/** What a metric written as `text` gives on the values of `model`. */
const valueOf = (text: string, model: ExpressionModel) => {
  const analysis = analyzeExpression(text, model, { kind: "metric" });
  return analysis.tree === null
    ? null
    : evaluateExpression(analysis.tree, analysis, valuesOfModel(model));
};

describe("useNetExpressionModel", () => {
  it("gives a parameter its default where the run sets no value for it", () => {
    const model = modelWith({});

    expect(valueOf("Queue / rate", model)).toBe(10);
    expect(valueOf("IF(open, 1, 0)", model)).toBe(0);
    // A value left empty is no value: the default stands.
    expect(valueOf("Queue / rate", modelWith({ rate: "" }))).toBe(10);
  });

  it("gives a parameter the value the run starts with, as a scenario overrides it", () => {
    const model = modelWith({ rate: "2", open: "true" });

    expect(valueOf("Queue / rate", model)).toBe(5);
    expect(valueOf("IF(open, 1, 0)", model)).toBe(1);
  });

  it("leaves a parameter unknown where the value set for it is none of its type", () => {
    expect(valueOf("Queue / rate", modelWith({ rate: "fast" }))).toBeNull();
  });
});
