import {
  getPlaceDynamicsEquationIds,
  placeUsesDifferentialEquation,
} from "@hashintel/petrinaut-core";

import {
  transitionInputPlaceIds,
  transitionOutputPlaceIds,
} from "../notebook-model";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type { NotebookCell } from "../notebook-model";
import type {
  Color,
  DifferentialEquation,
  Parameter,
  Place,
  Transition,
} from "@hashintel/petrinaut-core";

/** The token type of a place or an equation, as its id. */
const tokenType = (colorId: string | null): string => colorId ?? "untyped";

const placeSummary = (place: Place): string => {
  const parts = [tokenType(place.colorId)];
  const equationIds = place.dynamicsEnabled
    ? getPlaceDynamicsEquationIds(place)
    : [];
  if (equationIds.length > 0) {
    parts.push(`d/dt: ${equationIds.join(" + ")}`);
  }
  if (place.isPort) {
    parts.push("port");
  }
  return parts.join(" · ");
};

const transitionSummary = (transition: Transition): string => {
  const inputs = transitionInputPlaceIds(transition);
  const outputs = transitionOutputPlaceIds(transition);
  return `${inputs.join(", ") || "∅"} → ${outputs.join(", ") || "∅"}`;
};

const colorSummary = (color: Color): string =>
  color.elements.length === 0
    ? "no fields"
    : color.elements
        .map((element) => `${element.id}: ${element.type}`)
        .join(", ");

/** A parameter's row leads with its name: the summary is what code reads. */
const parameterSummary = (parameter: Parameter): string =>
  `${parameter.id} = ${parameter.defaultValue} (${parameter.type})`;

const equationSummary = (
  net: ActiveNetDefinition,
  equation: DifferentialEquation,
): string => {
  const places = net.places.filter((place) =>
    placeUsesDifferentialEquation(place, equation.id),
  );
  return `${tokenType(equation.colorId)} · ${places.length} place${places.length === 1 ? "" : "s"}`;
};

/** What a cell's row shows of its entity beside its name. */
export const cellPresentation = (
  net: ActiveNetDefinition,
  cell: NotebookCell,
): { iconColor: string | undefined; summary: string } => {
  switch (cell.kind) {
    case "place":
      return {
        iconColor: net.types.find(({ id }) => id === cell.place.colorId)
          ?.displayColor,
        summary: placeSummary(cell.place),
      };
    case "transition":
      return {
        iconColor: undefined,
        summary: transitionSummary(cell.transition),
      };
    case "type":
      return {
        iconColor: cell.color.displayColor,
        summary: colorSummary(cell.color),
      };
    case "differentialEquation":
      return {
        iconColor: undefined,
        summary: equationSummary(net, cell.equation),
      };
    case "parameter":
      return {
        iconColor: undefined,
        summary: parameterSummary(cell.parameter),
      };
  }
};
