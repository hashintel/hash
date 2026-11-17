/**
 * The few shapes the component examples are written in: uncoloured places
 * and ports, transitions that fire at a rate, components, instances, fusions
 * and a starting stock. Positions are given in grid cells.
 */

import { GRID_SIZE } from "../../grid-size";

import type {
  Component,
  ComponentInstance,
  DefaultImplementation,
  Fusion,
  FusionMember,
  InputArcType,
  Parameter,
  Place,
  PortDirection,
  Scenario,
  Transition,
} from "../../types/sdcpn";

type Cell = [column: number, row: number];

const at = ([column, row]: Cell) => ({
  x: column * GRID_SIZE,
  y: row * GRID_SIZE,
});

export const place = (
  id: string,
  name: string,
  description: string,
  cell: Cell,
  extra: Partial<Place> = {},
): Place => ({
  id,
  name,
  description,
  colorId: null,
  dynamicsEnabled: false,
  ...at(cell),
  ...extra,
});

/** A place on a component's boundary, with the direction it promises. */
export const port = (
  id: string,
  name: string,
  direction: PortDirection,
  description: string,
  cell: Cell,
): Place =>
  place(id, name, description, cell, {
    isPort: true,
    portDirection: direction,
  });

/**
 * A transition over uncoloured places that fires at `rate`, an expression
 * over `parameters`. It takes one token from each place of `from`, needs one
 * in each of `reads` without taking it, waits for each of `unless` to be
 * empty, and puts one into each of `to`.
 */
export const step = ({
  id,
  name,
  description,
  from = [],
  reads = [],
  unless = [],
  to = [],
  rate,
  cell,
}: {
  id: string;
  name: string;
  description: string;
  from?: string[];
  reads?: string[];
  unless?: string[];
  to?: string[];
  rate: string;
  cell: Cell;
}): Transition => {
  const arcs = (placeIds: string[], type: InputArcType) =>
    placeIds.map((placeId) => ({ placeId, weight: 1, type }));
  return {
    id,
    name,
    description,
    inputArcs: [
      ...arcs(from, "standard"),
      ...arcs(reads, "read"),
      ...arcs(unless, "inhibitor"),
    ],
    outputArcs: to.map((placeId) => ({ placeId, weight: 1 })),
    lambdaType: "stochastic",
    lambdaCode: `return ${rate};`,
    transitionKernelCode: "",
    ...at(cell),
  };
};

export const rate = (
  id: string,
  name: string,
  variableName: string,
  defaultValue: number,
): Parameter => ({
  id,
  name,
  variableName,
  type: "real",
  defaultValue: String(defaultValue),
});

/** A component, which `body` can make an interface or an implementation. */
export const component = (
  id: string,
  name: string,
  description: string,
  body: Omit<Partial<Component>, "id" | "name" | "description"> &
    Pick<Component, "places">,
): Component => ({
  id,
  name,
  description,
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...body,
});

export const instance = (
  id: string,
  name: string,
  componentId: string,
  cell: Cell,
  extra: Partial<ComponentInstance> = {},
): ComponentInstance => ({
  id,
  name,
  component: { id: componentId },
  parameterValues: {},
  ...at(cell),
  ...extra,
});

/** The component the document runs for an interface, unless an instance chooses another. */
export const bind = (
  interfaceId: string,
  componentId: string,
): DefaultImplementation => ({
  interface: { id: interfaceId },
  component: { id: componentId },
});

export const portOf = (
  componentInstanceId: string,
  portPlaceId: string,
): FusionMember => ({
  kind: "componentPort",
  componentInstanceId,
  portPlaceId,
});

export const placeOf = (placeId: string): FusionMember => ({
  kind: "place",
  placeId,
});

export const fuse = (
  id: string,
  name: string,
  ...members: FusionMember[]
): Fusion => ({
  id,
  name,
  members,
});

/**
 * A scenario that starts the run with `counts[placeId]` tokens in each place
 * named.
 */
export const stock = (
  id: string,
  name: string,
  description: string,
  counts: Record<string, number>,
): Scenario => ({
  id,
  name,
  description,
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: {
    type: "adhoc",
    content: {
      variables: [],
      netParameters: [],
      places: Object.fromEntries(
        Object.entries(counts).map(([placeId, count]) => [
          placeId,
          {
            kind: "uncoloured",
            count: { expression: String(count), optimize: null },
          },
        ]),
      ),
    },
  },
});
