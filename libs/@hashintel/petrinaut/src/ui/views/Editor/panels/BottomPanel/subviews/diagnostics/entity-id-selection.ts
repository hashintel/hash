import type { EntityIdProblem, SelectionItem } from "@hashintel/petrinaut-core";

/**
 * The selection that shows the entity of a problem, or null where there is
 * none to make: the entity is in another net than the open one, or the
 * selection cannot name its kind, as with a component, a metric, a scenario,
 * a token attribute and a scenario parameter.
 */
export const selectionOfEntityIdProblem = (
  problem: EntityIdProblem,
  activeComponentId: string | null,
): SelectionItem | null => {
  if (problem.componentId !== activeComponentId) {
    return null;
  }
  switch (problem.entityKind) {
    case "place":
    case "transition":
    case "componentInstance":
    case "fusion":
    case "type":
    case "differentialEquation":
    case "parameter":
      return { type: problem.entityKind, id: problem.id };
    default:
      return null;
  }
};
