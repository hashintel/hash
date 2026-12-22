import { use } from "react";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useSDCPNState } from "../../../../../../../react/document/sdcpn-context";
import { useOpenNetVisualizerList } from "../../../../../../../react/state/use-open-net-visualizers";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import {
  AddConstraintAction,
  AddDifferentialEquationAction,
  AddMetricAction,
  AddParameterAction,
  AddTypeAction,
  AddVisualizerAction,
} from "./add-entity-actions";
import {
  entityGroups,
  type EntityGroup,
  type EntityGroupId,
} from "./entity-groups";

import type { Metric, ModelConstraint } from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

const noMetrics: readonly Metric[] = [];
const noConstraints: readonly ModelConstraint[] = [];

/** The Add button of each group that has one, by the group's id. */
const addActions: Partial<Record<EntityGroupId, ComponentType>> = {
  "group-types": AddTypeAction,
  "group-equations": AddDifferentialEquationAction,
  "group-parameters": AddParameterAction,
  "group-metrics": AddMetricAction,
  "group-constraints": AddConstraintAction,
  "group-visualizers": AddVisualizerAction,
};

/** The groups of the active net's entities, each with its Add button. */
export const useEntityTreeItems = (): EntityGroup[] => {
  // The lists the groups are made of, and not the net: the net is a new
  // object when an instance or a fusion changes, which no group shows.
  const {
    activeNet: {
      places,
      transitions,
      types,
      differentialEquations,
      parameters,
    },
    activeComponentId,
  } = use(ActiveNetContext);
  const extensions = useSDCPNState((document) => document.extensions);
  const metrics = useSDCPNState(
    (document) => document.petriNetDefinition.metrics,
  );
  const constraints = useSDCPNState(
    (document) => document.petriNetDefinition.constraints,
  );
  const visualizers = useOpenNetVisualizerList();
  const { showMutationActions } = usePetrinautPresentation();

  // Adding an entity is a mutation, so a presentation that hides authoring
  // chrome hides a group's Add button with it.
  return entityGroups(
    { places, transitions, types, differentialEquations, parameters },
    extensions,
    // Metrics and constraints read the root net, so only it lists them.
    activeComponentId === null ? (metrics ?? noMetrics) : undefined,
    activeComponentId === null ? (constraints ?? noConstraints) : undefined,
    visualizers,
  ).map((group) => ({
    ...group,
    action: showMutationActions ? addActions[group.id] : undefined,
  }));
};
