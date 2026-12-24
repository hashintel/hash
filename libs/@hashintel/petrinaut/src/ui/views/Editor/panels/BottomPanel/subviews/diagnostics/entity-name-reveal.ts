import type {
  EntityNameProblem,
  SelectionItem,
} from "@hashintel/petrinaut-core";

/** Where the entity of a name problem is: the net to open, and what to select in it. */
export type EntityNameReveal = {
  /** The component whose net holds the entity, or null for the root net. */
  componentId: string | null;
  /** Absent for a component, which is shown by opening its net. */
  selection?: SelectionItem;
};

/**
 * Where a click on a name problem leads, or null where the editor has
 * nothing to open: a scenario and a scenario parameter are edited in
 * Simulate mode, and the selection cannot name them.
 *
 * A token attribute is shown by its token type, whose panel lists it. A
 * metric and a constraint belong to the document and are listed with the
 * root net, which is the net their problem opens.
 */
export const revealOfEntityNameProblem = (
  problem: EntityNameProblem,
): EntityNameReveal | null => {
  const { componentId } = problem;
  switch (problem.entityKind) {
    case "place":
    case "transition":
    case "componentInstance":
    case "type":
    case "differentialEquation":
    case "parameter":
    case "metric":
    case "constraint":
    case "visualizer":
      return {
        componentId,
        selection: { type: problem.entityKind, id: problem.id },
      };
    case "typeElement":
      return problem.ownerId === undefined
        ? null
        : { componentId, selection: { type: "type", id: problem.ownerId } };
    case "component":
      return { componentId: problem.id };
    default:
      return null;
  }
};
