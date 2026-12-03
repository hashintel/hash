import { generateFusionKey } from "../../flow-net-keys.js";
import {
  createPayloadColor,
  pendingColor,
  stepFailureColor,
} from "./colors.js";
import { createPlace, placeEndpoint } from "./net-elements.js";

import type { ValueShape } from "./flow-steps.js";
import type { FlowTransition, Labelled } from "./net-elements.js";
import type {
  ArcEndpoint,
  Color,
  ComponentInstance,
  ComponentPortArcEndpoint,
  Fusion,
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
  const fusions: Labelled<Fusion>[] = [];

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
    fusions,
    registerColor,
    registerPayloadColor: ({ payloadKind, array }: ValueShape) =>
      registerColor(createPayloadColor(payloadKind, array)),
    addPlace: (place: Parameters<typeof createPlace>[0]) => {
      const created = createPlace(place);
      places.push(created);
      return created;
    },
    addTransitions: (...newTransitions: FlowTransition[]) => {
      transitions.push(...newTransitions);
    },
    addComponentInstance: (instance: Labelled<ComponentInstance>) => {
      componentInstances.push(instance);
    },
    /**
     * Fuses ports of steps' instances with a place of the root net, which anchors the fusion. The fused place is
     * the anchor, which kernels address it by, and the fusion is labelled after it.
     */
    addFusion: (
      anchor: Labelled<Place>,
      ports: readonly [ComponentPortArcEndpoint, ...ComponentPortArcEndpoint[]],
    ) => {
      fusions.push({
        id: generateFusionKey(anchor.id),
        label: `${anchor.label} fusion`,
        /* Layout links the first member to the rest, so the ports come first to follow their tokens into the anchor. */
        members: [...ports, placeEndpoint(anchor.id)],
      });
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
