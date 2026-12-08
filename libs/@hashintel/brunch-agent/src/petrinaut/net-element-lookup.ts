import {
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
  type SDCPN,
  type Transition,
} from "@hashintel/petrinaut-core";

import { namesId } from "./net-element-ids";
import { netElementKinds, type NetElementKind } from "./petrinaut-tool-effects";

import type { NetElementAddress } from "../ledger/construction/reflections";

/** A net element as the document holds it: its kind and its stored ID. */
export interface NetElement {
  readonly kind: NetElementKind;
  readonly id: string;
}

/** The IDs Petrinaut generates for a transition's arcs. */
const arcIdsOf = (transition: Transition): string[] => [
  ...transition.inputArcs.map((arc) =>
    generateArcId({
      inputId: getArcEndpointKey(getArcEndpoint(arc)),
      outputId: transition.id,
    }),
  ),
  ...transition.outputArcs.map((arc) =>
    generateArcId({
      inputId: transition.id,
      outputId: getArcEndpointKey(getArcEndpoint(arc)),
    }),
  ),
];

/** The stored IDs of the net's elements of one kind, in the root net and its components. */
const elementIds = (net: SDCPN, kind: NetElementKind): string[] => {
  const nets = [net, ...(net.components ?? [])];
  switch (kind) {
    case "place":
      return nets.flatMap(({ places }) => places.map(({ id }) => id));
    case "transition":
      return nets.flatMap(({ transitions }) => transitions.map(({ id }) => id));
    case "arc":
      return nets.flatMap(({ transitions }) => transitions.flatMap(arcIdsOf));
    case "type":
      return nets.flatMap(({ types }) => types.map(({ id }) => id));
    case "typeElement":
      return nets.flatMap(({ types }) =>
        types.flatMap(({ elements }) =>
          elements.map(({ elementId }) => elementId),
        ),
      );
    case "differentialEquation":
      return nets.flatMap(({ differentialEquations }) =>
        differentialEquations.map(({ id }) => id),
      );
    case "parameter":
      return nets.flatMap(({ parameters }) => parameters.map(({ id }) => id));
    case "componentInstance":
      return nets.flatMap(({ componentInstances }) =>
        (componentInstances ?? []).map(({ id }) => id),
      );
    case "fusion":
      return nets.flatMap(({ fusions }) => (fusions ?? []).map(({ id }) => id));
    case "scenario":
      return (net.scenarios ?? []).map(({ id }) => id);
    case "metric":
      return (net.metrics ?? []).map(({ id }) => id);
    case "component":
      return (net.components ?? []).map(({ id }) => id);
  }
};

/**
 * The element of the net an address names, with its kind and the ID the
 * document stores for it; absent when the net holds no such element. An
 * address carries only an ID, which may be one the model invented, so it
 * matches as `namesId` does.
 */
export const lookUpNetElement = (
  net: SDCPN,
  address: NetElementAddress,
): NetElement | undefined => {
  for (const kind of netElementKinds) {
    const id = elementIds(net, kind).find((stored) =>
      namesId(address.id, stored),
    );
    if (id !== undefined) {
      return { kind, id };
    }
  }
  return undefined;
};
