/**
 * The place an arc reaches, with the token type of that place.
 *
 * An id is unique within its net: the root net and a component can each
 * define a token type `Customer`, with different attributes. A place names a
 * token type of the net that holds the place, so the type is read there and
 * the types of two nets are never looked up together. A place of the net the
 * arc belongs to takes its type from that net, and a port of a component
 * instance from the component the instance instantiates.
 */
import { resolveComponent } from "../composition/interfaces";
import { getArcEndpoint } from "../document/arc-endpoints";

import type { ResolvedLibraries } from "../composition/libraries";
import type {
  Color,
  ComponentInstance,
  ComponentReference,
  ID,
  InputArc,
  OutputArc,
  Place,
  SDCPN,
} from "../types/sdcpn";

/** The net an arc belongs to: the root net or a component. */
export type ArcNet = {
  places: Place[];
  /** The net's token types. Absent, the root net's. */
  types?: Color[];
  componentInstances?: ComponentInstance[];
};

/** The options `createArcPlaceResolver` takes, with the same meaning. */
export type ArcTokenTypeResolverOptions = {
  componentPortsEnabled?: boolean;
  /** The libraries the document's imports resolved to: the ports of their components resolve too. */
  libraries?: ResolvedLibraries;
};

export type ArcPlace = {
  place: Place;
  /**
   * The place's token type, of the net that holds the place. `undefined` for
   * an uncoloured place, and for a place that names no type of its net.
   */
  tokenType: Color | undefined;
  /**
   * For a port of a component instance: the component that holds the port
   * and its token type. Absent for a place of the net the arc belongs to.
   */
  component?: ComponentReference;
};

export type ArcTokenTypeResolver = (
  arc: InputArc | OutputArc,
) => ArcPlace | undefined;

/**
 * A resolver for the arcs of `net`. It reaches the place
 * `createArcPlaceResolver` reaches under the same options, and `undefined`
 * where that one does.
 *
 * It indexes the places and the instances of `net` when it is made, and the
 * token types of a net when a place of that net is first asked for. Make a
 * new one after the document changes.
 */
export const createArcTokenTypeResolver = (
  sdcpn: SDCPN,
  net: ArcNet = sdcpn,
  { componentPortsEnabled = true, libraries }: ArcTokenTypeResolverOptions = {},
): ArcTokenTypeResolver => {
  const placeById = new Map(net.places.map((place) => [place.id, place]));
  const componentById = new Map(
    (sdcpn.components ?? []).map((component) => [component.id, component]),
  );
  const instanceById = new Map(
    (net.componentInstances ?? []).map((instance) => [instance.id, instance]),
  );
  const netTypes = net.types ?? sdcpn.types;

  const typeByIdOfNet = new Map<readonly Color[], Map<ID, Color>>();
  const tokenTypeOf = (
    place: Place,
    types: readonly Color[],
  ): Color | undefined => {
    if (!place.colorId) {
      return undefined;
    }
    let typeById = typeByIdOfNet.get(types);
    if (!typeById) {
      typeById = new Map(types.map((type) => [type.id, type]));
      typeByIdOfNet.set(types, typeById);
    }
    return typeById.get(place.colorId);
  };

  return (arc) => {
    const endpoint = getArcEndpoint(arc);

    if (endpoint.kind === "place") {
      const place = placeById.get(endpoint.placeId);
      return place && { place, tokenType: tokenTypeOf(place, netTypes) };
    }
    if (!componentPortsEnabled) {
      return undefined;
    }

    const instance = instanceById.get(endpoint.componentInstanceId);
    const component = instance
      ? resolveComponent(sdcpn, instance.component, libraries, componentById)
      : undefined;
    const port = component?.places.find(
      (place) => place.id === endpoint.portPlaceId && place.isPort,
    );
    if (!instance || !component || !port) {
      return undefined;
    }

    const { from, id } = instance.component;
    return {
      place: port,
      tokenType: tokenTypeOf(port, component.types),
      component: from === undefined ? { id } : { from, id },
    };
  };
};
