import { getArcEndpoint, uniqueEntityId } from "@hashintel/petrinaut-core";

import { placeEndpoint } from "./net-elements.js";

import type {
  ConnectedValue,
  FlowNetIds,
  InputSource,
  TransitionMetadata,
} from "../../flow-net-metadata.js";
import type { FlowTransition, Labelled } from "./net-elements.js";
import type {
  ArcEndpoint,
  EntityIdKind,
  InputArc,
  OutputArc,
  Place,
  PlaceArcEndpoint,
  Transition,
} from "@hashintel/petrinaut-core";

type Keyed = Labelled<{ id: string }>;

/**
 * Gives each element of one net (the root net, or a subnet) its id in the compiled net: its label in the case of
 * its kind, cut to the length of an id. Ids are unique within a net across kinds, so an element whose id another
 * already has takes a number (`Queue`, `Queue2`).
 *
 * Places and instances come first, in the order they were added, as kernels read them by id, then colours and
 * transitions. The order is a function of the flow definition alone, and so are the ids.
 */
export const assignNetIds = ({
  places,
  componentInstances = [],
  colors,
  transitions,
}: {
  places: readonly Keyed[];
  componentInstances?: readonly Keyed[];
  colors: readonly Keyed[];
  transitions: readonly Keyed[];
}): FlowNetIds => {
  const ids: FlowNetIds = {};
  const taken = new Set<string>();

  const assign = (kind: EntityIdKind, elements: readonly Keyed[]) => {
    for (const { id: key, label } of elements) {
      const id = uniqueEntityId(kind, label, taken);

      taken.add(id);
      ids[key] = id;
    }
  };

  assign("place", places);
  assign("componentInstance", componentInstances);
  assign("type", colors);
  assign("transition", transitions);

  return ids;
};

/** Looks up the id of the element built under `key`. */
export const idOfKey = (ids: FlowNetIds, key: string) => {
  const id = Object.hasOwn(ids, key) ? ids[key] : undefined;

  if (id === undefined) {
    throw new Error(`Nothing was built under the key "${key}"`);
  }

  return id;
};

/** Turns an endpoint given by key into the same endpoint given by id. */
export type ResolveEndpoint = (endpoint: ArcEndpoint) => ArcEndpoint;

/** A place of the root net given by key, as the same place given by id. */
export const withPlaceEndpointId = (
  endpoint: PlaceArcEndpoint,
  ids: FlowNetIds,
): PlaceArcEndpoint => placeEndpoint(idOfKey(ids, endpoint.placeId));

/** An element as it is in the compiled net: under its id, without the label the id was made from. */
export const withId = <Element extends Keyed>(
  { label: _label, ...element }: Element,
  ids: FlowNetIds,
): Omit<Element, "label"> => ({ ...element, id: idOfKey(ids, element.id) });

/** A place as it is in the compiled net: under its id, typed by its colour's id. */
export const withPlaceIds = (
  place: Labelled<Place>,
  ids: FlowNetIds,
): Place => ({
  ...withId(place, ids),
  colorId: place.colorId === null ? null : idOfKey(ids, place.colorId),
});

const withEndpointId = <Arc extends InputArc | OutputArc>(
  arc: Arc,
  resolveEndpoint: ResolveEndpoint,
): Arc => ({ ...arc, endpoint: resolveEndpoint(getArcEndpoint(arc)) });

/** A transition's metadata with the places it holds given by id. */
const withMetadataEndpointIds = (
  metadata: TransitionMetadata,
  ids: FlowNetIds,
): TransitionMetadata => {
  const resolveEndpoint = (endpoint: PlaceArcEndpoint) =>
    withPlaceEndpointId(endpoint, ids);

  const resolveValue = (value: ConnectedValue): ConnectedValue => ({
    ...value,
    from: resolveEndpoint(value.from),
  });

  const resolveSource = (source: InputSource): InputSource => {
    switch (source.kind) {
      case "value":
        return resolveValue(source);
      case "built":
        return {
          ...source,
          parts: Object.fromEntries(
            Object.entries(source.parts).map(
              ([partKey, part]): [string, ConnectedValue] => [
                partKey,
                resolveValue(part),
              ],
            ),
          ),
        };
      default:
        return source;
    }
  };

  switch (metadata.role) {
    case "startStep":
      return {
        ...metadata,
        inputSources: Object.fromEntries(
          Object.entries(metadata.inputSources).map(
            ([inputName, source]): [string, InputSource] => [
              inputName,
              resolveSource(source),
            ],
          ),
        ),
        ...(metadata.paths
          ? { paths: metadata.paths.map(resolveEndpoint) }
          : {}),
      };
    case "startForEach":
      return {
        ...metadata,
        ...("array" in metadata
          ? { array: resolveEndpoint(metadata.array) }
          : {}),
        ...(metadata.paths
          ? { paths: metadata.paths.map(resolveEndpoint) }
          : {}),
      };
    default:
      return metadata;
  }
};

/** A transition as it is in the compiled net: under its id, with its arcs and its metadata naming places by id. */
export const withTransitionIds = (
  transition: FlowTransition,
  ids: FlowNetIds,
  resolveEndpoint: ResolveEndpoint,
): Transition => ({
  ...withId(transition, ids),
  metadata: withMetadataEndpointIds(transition.metadata, ids),
  inputArcs: transition.inputArcs.map((arc) =>
    withEndpointId(arc, resolveEndpoint),
  ),
  outputArcs: transition.outputArcs.map((arc) =>
    withEndpointId(arc, resolveEndpoint),
  ),
});
