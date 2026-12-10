import {
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";

import { storedIdForms } from "./net-element-ids";
import { netElementKinds, type NetElementKind } from "./petrinaut-tool-effects";

import type { NetElementAddress } from "../ledger/construction/reflections";
import type { NetStructure } from "./net-readers";

type NetTransition = NetStructure["transitions"][number];

/** A net element as the document holds it: its kind and its stored ID. */
export interface NetElement {
  readonly kind: NetElementKind;
  readonly id: string;
}

/** The IDs Petrinaut generates for a transition's arcs. */
const arcIdsOf = (transition: NetTransition): string[] => [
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
export const elementIds = (
  net: NetStructure,
  kind: NetElementKind,
): string[] => {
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
 * Finds every element of one net an address names, each with its kind and the
 * ID the document stores for it, in `netElementKinds` order and then in the
 * net's order; empty when the net holds none.
 */
export type NetElementLookup = (
  address: NetElementAddress,
) => readonly NetElement[];

const indexNetElements = (net: NetStructure): NetElementLookup => {
  const index = new Map<string, NetElement[]>();
  for (const kind of netElementKinds) {
    for (const id of elementIds(net, kind)) {
      const named = index.get(id);
      if (named === undefined) {
        index.set(id, [{ kind, id }]);
      } else if (!named.some((element) => element.kind === kind)) {
        named.push({ kind, id });
      }
    }
  }
  return (address) => {
    const found = [...storedIdForms(address.id)].flatMap(
      (form) => index.get(form) ?? [],
    );
    // Forms that name different stored IDs each add their elements; order them
    // as the index does.
    return found.length < 2
      ? found
      : found.sort(
          (left, right) =>
            netElementKinds.indexOf(left.kind) -
            netElementKinds.indexOf(right.kind),
        );
  };
};

const lookups = new WeakMap<NetStructure, NetElementLookup>();

/**
 * The lookup over one net's elements, a document's net or the structure a
 * read shows, indexed once per net object. An address
 * carries only an ID, which may be one the model invented, and it names every
 * element whose stored ID is one of that ID's `storedIdForms`, the same rule
 * `namesId` applies. Petrinaut stores the ID the model writes and checks none
 * against the net it joins, so a place and a transition, or two places, can
 * hold one ID: the address names each of them, and no kind is preferred.
 * Elements of one kind holding one ID are found once, as the editor selects
 * them by kind and ID.
 *
 * The index is cached against the net object, which is sound because a
 * Petrinaut document never changes a net in place: each change produces a
 * new net.
 */
export const netElementLookupOf = (net: NetStructure): NetElementLookup => {
  const cached = lookups.get(net);
  if (cached !== undefined) {
    return cached;
  }
  const lookup = indexNetElements(net);
  lookups.set(net, lookup);
  return lookup;
};

/** Whether an address names the element: the lookup finds it for the address. */
export const addressNamesElement = (
  lookup: NetElementLookup,
  address: NetElementAddress,
  element: NetElement,
): boolean =>
  lookup(address).some(
    ({ kind, id }) => kind === element.kind && id === element.id,
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The name of the first item of the net or its components that holds `storedId`. */
export const nameHoldingId = (
  net: NetStructure,
  storedId: string,
): string | undefined => {
  const search = (value: unknown): string | undefined => {
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = search(item);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    if (!isRecord(value)) return undefined;
    if (
      (value.id === storedId || value.elementId === storedId) &&
      typeof value.name === "string"
    )
      return value.name;
    return search(
      Object.values(value).filter((item) => typeof item === "object"),
    );
  };
  return search(net);
};
