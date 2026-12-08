import {
  canonicalizeArcId,
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
  type SDCPN,
  toPetrinautId,
  type Transition,
} from "@hashintel/petrinaut-core";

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
 * Finds the element of one net an address names, with its kind and the ID the
 * document stores for it; absent when the net holds no such element.
 */
export type NetElementLookup = (
  address: NetElementAddress,
) => NetElement | undefined;

/**
 * Indexes a net's elements once, for looking up any number of addresses
 * against that net. An address carries only an ID, which may be one the model
 * invented, so it matches a stored ID as `namesId` does: as written, as
 * `toPetrinautId` converts it, or as `canonicalizeArcId` canonicalises it.
 * Nothing stops a net holding the same ID under two kinds, such as a place
 * and a transition; such an ID resolves to the first of them in
 * `netElementKinds` order. Where the written ID matches more than one stored
 * ID, the element first in that order, and then in the net, wins.
 */
export const netElementLookupOf = (net: SDCPN): NetElementLookup => {
  const index = new Map<string, { element: NetElement; order: number }>();
  for (const kind of netElementKinds) {
    for (const id of elementIds(net, kind)) {
      if (!index.has(id)) {
        index.set(id, { element: { kind, id }, order: index.size });
      }
    }
  }
  return (address) => {
    const written = address.id;
    let found: { element: NetElement; order: number } | undefined;
    for (const form of [
      written,
      toPetrinautId(written),
      canonicalizeArcId(written),
    ]) {
      const entry = index.get(form);
      if (entry && (found === undefined || entry.order < found.order)) {
        found = entry;
      }
    }
    return found?.element;
  };
};
