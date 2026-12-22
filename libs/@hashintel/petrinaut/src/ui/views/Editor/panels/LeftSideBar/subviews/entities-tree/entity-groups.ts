import {
  ConstraintIcon,
  DifferentialEquationIcon,
  MetricIcon,
  ParameterIcon,
  PlaceIcon,
  TokenTypeIcon,
  TransitionIcon,
  VisualizerIcon,
} from "../../../../../../shared/entity-icons";

import type { ActiveNetDefinition } from "../../../../../../../react/document/active-net-context";
import type {
  Metric,
  ModelConstraint,
  NetVisualizer,
  PetrinautExtensionSettings,
  SelectionItem,
} from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

/** An entity of a net as the sidebar lists it: a row of the tree, a result of the search. */
export interface EntityItem {
  id: string;
  type:
    | "place"
    | "transition"
    | "type"
    | "differentialEquation"
    | "parameter"
    | "metric"
    | "constraint"
    | "visualizer";
  /** The name code reads the entity by. */
  name: string;
  /** The wording a row shows above the name, for an entity that has one. */
  title?: string;
  iconColor?: string;
}

export type EntityGroupId =
  | "group-nodes"
  | "group-types"
  | "group-equations"
  | "group-parameters"
  | "group-metrics"
  | "group-constraints"
  | "group-visualizers";

/** A collapsible header row of the tree with the entities below it. */
export interface EntityGroup {
  id: EntityGroupId;
  name: string;
  /** Shown in place of the rows while the group has none. */
  emptyGroupMessage: string;
  /** Shown at the right of the header, such as an add button. */
  action?: ComponentType;
  children: EntityItem[];
}

export const entityIcons: Record<
  EntityItem["type"],
  ComponentType<{ size: number }>
> = {
  place: PlaceIcon,
  transition: TransitionIcon,
  type: TokenTypeIcon,
  differentialEquation: DifferentialEquationIcon,
  parameter: ParameterIcon,
  metric: MetricIcon,
  constraint: ConstraintIcon,
  visualizer: VisualizerIcon,
};

export const selectionItemOf = ({ type, id }: EntityItem): SelectionItem => ({
  type,
  id,
});

/**
 * The entities each group mounts with the list, in the order of `groups`: the
 * first `limit` entities in sight, from the top. A collapsed group shows none
 * of its entities, so none of them counts and none mounts.
 */
export const entitiesMountedFirst = (
  groups: EntityGroup[],
  collapsedGroups: ReadonlySet<string>,
  limit: number,
): EntityItem[][] => {
  let rowsLeft = limit;
  return groups.map((group) => {
    const entities = collapsedGroups.has(group.id)
      ? []
      : group.children.slice(0, rowsLeft);
    rowsLeft -= entities.length;
    return entities;
  });
};

/** The title of an entity that has one, as a row takes it. */
const titleOf = ({ title }: { title?: string }): { title?: string } =>
  title === undefined ? {} : { title };

/**
 * The entities of a net in the order the sidebar lists them, under the groups
 * the document's extensions allow. Metrics and constraints belong to the
 * document and not to a net: the caller passes them where the net shown is
 * the root net, and leaves them out inside a component. Visualizers belong to
 * the net shown, whichever it is.
 */
export const entityGroups = (
  {
    places,
    transitions,
    types,
    differentialEquations,
    parameters,
  }: Pick<
    ActiveNetDefinition,
    "places" | "transitions" | "types" | "differentialEquations" | "parameters"
  >,
  extensions: PetrinautExtensionSettings,
  metrics?: readonly Metric[],
  constraints?: readonly ModelConstraint[],
  visualizers?: readonly NetVisualizer[],
): EntityGroup[] => [
  {
    id: "group-nodes",
    name: "Nodes",
    emptyGroupMessage: "No nodes",
    children: [
      ...places.map((place) => ({
        id: place.id,
        type: "place" as const,
        name: place.name || `Place ${place.id}`,
        ...titleOf(place),
      })),
      ...transitions.map((transition) => ({
        id: transition.id,
        type: "transition" as const,
        name: transition.name || `Transition ${transition.id}`,
        ...titleOf(transition),
      })),
    ],
  },
  ...(extensions.colors
    ? [
        {
          id: "group-types" as const,
          name: "Token Types",
          emptyGroupMessage: "No token types",
          children: types.map((type) => ({
            id: type.id,
            type: "type" as const,
            name: type.name,
            ...titleOf(type),
            iconColor: type.displayColor,
          })),
        },
      ]
    : []),
  ...(extensions.colors && extensions.dynamics
    ? [
        {
          id: "group-equations" as const,
          name: "Differential Equations",
          emptyGroupMessage: "No differential equations",
          children: differentialEquations.map((equation) => ({
            id: equation.id,
            type: "differentialEquation" as const,
            name: equation.name,
            ...titleOf(equation),
          })),
        },
      ]
    : []),
  ...(extensions.parameters
    ? [
        {
          id: "group-parameters" as const,
          name: "Parameters",
          emptyGroupMessage: "No parameters",
          children: parameters.map((parameter) => ({
            id: parameter.id,
            type: "parameter" as const,
            name: parameter.name,
            ...titleOf(parameter),
          })),
        },
      ]
    : []),
  ...(metrics
    ? [
        {
          id: "group-metrics" as const,
          name: "Metrics",
          emptyGroupMessage: "No metrics",
          children: metrics.map((metric) => ({
            id: metric.id,
            type: "metric" as const,
            name: metric.name,
            ...titleOf(metric),
          })),
        },
      ]
    : []),
  ...(constraints
    ? [
        {
          id: "group-constraints" as const,
          name: "Constraints",
          emptyGroupMessage: "No constraints",
          children: constraints.map((constraint) => ({
            id: constraint.id,
            type: "constraint" as const,
            name: constraint.name,
            ...titleOf(constraint),
          })),
        },
      ]
    : []),
  ...(extensions.colors && visualizers
    ? [
        {
          id: "group-visualizers" as const,
          name: "Visualizers",
          emptyGroupMessage: "No visualizers",
          children: visualizers.map((visualizer) => ({
            id: visualizer.id,
            type: "visualizer" as const,
            name: visualizer.name,
            ...titleOf(visualizer),
          })),
        },
      ]
    : []),
];
