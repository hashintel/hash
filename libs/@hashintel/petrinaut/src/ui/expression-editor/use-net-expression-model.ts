import { use } from "react";

import {
  expressionModelOfNet,
  type ExpressionModel,
  type Metric,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { SimulationContext } from "../../react/simulation/context";

/**
 * The names an expression of the root net reads, with the values they have
 * in the initial marking. `metrics` stands in for the document's metrics
 * where one of them is being written and not saved yet.
 */
export const useNetExpressionModel = (
  metrics?: readonly Pick<Metric, "id" | "name" | "code">[],
): ExpressionModel => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { initialMarking } = use(SimulationContext);
  return expressionModelOfNet(
    metrics
      ? { ...petriNetDefinition, metrics: [...metrics] }
      : petriNetDefinition,
    initialMarking,
  );
};
