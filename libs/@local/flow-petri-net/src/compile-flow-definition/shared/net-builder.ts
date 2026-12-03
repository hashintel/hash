import {
  createPayloadColor,
  pendingColor,
  stepFailureColor,
} from "./colors.js";
import { createPlace } from "./net-elements.js";

import type { ValueShape } from "./flow-steps.js";
import type { FlowTransition, Labelled } from "./net-elements.js";
import type {
  ArcEndpoint,
  Color,
  ComponentInstance,
  Place,
} from "@hashintel/petrinaut-core";

/**
 * The root net as it's built: its places, transitions, colours and subnet instances, in the order they're added.
 * Each is under its key, and so is every reference to it, until the net is finished and each takes its id.
 */
export type NetBuilder = ReturnType<typeof createNetBuilder>;

export const createNetBuilder = () => {
  const colors = new Map<string, Labelled<Color>>(
    [pendingColor, stepFailureColor].map((color) => [color.id, color]),
  );

  const places: Labelled<Place>[] = [];
  const transitions: FlowTransition[] = [];
  const componentInstances: Labelled<ComponentInstance>[] = [];

  /** Transition key → the keys of the input ports it feeds that nothing is connected to. */
  const absentInputPorts = new Map<string, Set<string>>();

  const registerColor = (color: Labelled<Color>) => {
    colors.set(color.id, color);
    return color.id;
  };

  return {
    colors,
    places,
    transitions,
    componentInstances,
    registerColor,
    registerPayloadColor: ({ payloadKind, array }: ValueShape) =>
      registerColor(createPayloadColor(payloadKind, array)),
    addPlace: (place: Parameters<typeof createPlace>[0]) => {
      places.push(createPlace(place));
      return place.id;
    },
    addTransitions: (...newTransitions: FlowTransition[]) => {
      transitions.push(...newTransitions);
    },
    addComponentInstance: (instance: Labelled<ComponentInstance>) => {
      componentInstances.push(instance);
    },
    /** Records the input ports a transition feeds that nothing is connected to, which it gives absent tokens. */
    markAbsentInputPorts: (transitionKey: string, portKeys: string[]) => {
      absentInputPorts.set(transitionKey, new Set(portKeys));
    },
    isAbsentInputPort: (transitionKey: string, endpoint: ArcEndpoint) =>
      endpoint.kind === "componentPort" &&
      (absentInputPorts.get(transitionKey)?.has(endpoint.portPlaceId) ?? false),
  };
};
