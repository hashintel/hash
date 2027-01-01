import {
  type Component,
  parseArcId,
  type SDCPN,
  type SelectionItem,
} from "@hashintel/petrinaut-core";

import type { RunningTour, TourStep } from "../../../../tour/tour-player";

/** Whether `net` holds the object. A metric or a constraint is in no net: it belongs to the document. */
const holds = (
  net: SDCPN | Component,
  { type, id }: SelectionItem,
): boolean => {
  const isListed = (objects: readonly { id: string }[] = []) =>
    objects.some((object) => object.id === id);

  switch (type) {
    case "place":
      return isListed(net.places);
    case "transition":
      return isListed(net.transitions);
    case "arc": {
      const ends = parseArcId(id);

      return net.transitions.some(
        (transition) =>
          transition.id === ends?.sourceId || transition.id === ends?.targetId,
      );
    }
    case "componentInstance":
      return isListed(net.componentInstances);
    case "fusion":
      return isListed(net.fusions);
    case "type":
      return isListed(net.types);
    case "differentialEquation":
      return isListed(net.differentialEquations);
    case "parameter":
      return isListed(net.parameters);
    case "visualizer":
      return isListed(net.visualizers);
    case "metric":
    case "constraint":
      return false;
  }
};

/**
 * The net that holds the objects of the step that shows: the id of a component,
 * or `null` for the main net. The net that is open wins when it holds one.
 *
 * A step that names no object of a net, such as one about the whole net, is
 * about the net of the step before it, or else of the one after. A tour with no
 * such step leaves the open net as it is.
 */
export const netOfStep = (
  definition: SDCPN,
  { tour, index }: Pick<RunningTour, "tour" | "index">,
  openComponentId: string | null,
): string | null => {
  const nets = [
    { componentId: null, net: definition },
    ...(definition.components ?? []).map((component) => ({
      componentId: component.id,
      net: component,
    })),
  ].toSorted(
    (a, b) =>
      Number(b.componentId === openComponentId) -
      Number(a.componentId === openComponentId),
  );
  const netOf = ({ items }: TourStep) =>
    nets.find(({ net }) => items.some((item) => holds(net, item)));

  const steps = [
    ...tour.steps.slice(0, index + 1).toReversed(),
    ...tour.steps.slice(index + 1),
  ];
  for (const step of steps) {
    const holding = netOf(step);
    if (holding) {
      return holding.componentId;
    }
  }

  return openComponentId;
};
