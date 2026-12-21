import { use } from "react";

import {
  expressionModelOfNet,
  getOwn,
  type ExpressionModel,
  type Metric,
  type Parameter,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { SimulationContext } from "../../react/simulation/context";

/**
 * The parameters with the value set for the run as their default, which is
 * where the model of an expression takes the value of a parameter from. One
 * with no value set, or an empty one, keeps its own default.
 */
const withRunValues = (
  parameters: readonly Parameter[],
  values: Readonly<Record<string, string>>,
): Parameter[] =>
  parameters.map((parameter) => {
    const value = getOwn(values, parameter.name);
    return value === undefined || value === ""
      ? parameter
      : { ...parameter, defaultValue: value };
  });

/**
 * The names an expression of the root net reads, with the values a run
 * starts with: the tokens of the initial marking, and for each parameter the
 * value set for the run, which a selected scenario overrides, or its default
 * where none is set. `metrics` stands in for the document's metrics where one
 * of them is being written and not saved yet.
 */
export const useNetExpressionModel = (
  metrics?: readonly Pick<Metric, "name" | "expression" | "code">[],
): ExpressionModel => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { parameterValues, initialMarking } = use(SimulationContext);
  return expressionModelOfNet(
    {
      ...petriNetDefinition,
      ...(metrics ? { metrics } : {}),
      parameters: withRunValues(petriNetDefinition.parameters, parameterValues),
    },
    initialMarking,
  );
};
