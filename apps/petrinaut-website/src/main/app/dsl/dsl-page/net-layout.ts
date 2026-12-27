import {
  calculateGraphLayout,
  layoutNodeDimensions,
  type SDCPN,
} from "@hashintel/petrinaut-core";

type Layout = typeof calculateGraphLayout;
type Positions = Awaited<ReturnType<Layout>>;

/** What a layout depends on: the nodes and the arcs between them. */
export const structureKeyOf = (net: SDCPN): string =>
  JSON.stringify([
    net.places.map(({ id }) => id),
    net.transitions.map(({ id, inputArcs, outputArcs }) => [
      id,
      inputArcs.map(({ placeId }) => placeId),
      outputArcs.map(({ placeId }) => placeId),
    ]),
  ]);

/** `net` with each place and each transition at its position of `positions`. */
const withPositions = (net: SDCPN, positions: Positions): SDCPN => ({
  ...net,
  places: net.places.map((place) => ({ ...place, ...positions[place.id] })),
  transitions: net.transitions.map((transition) => ({
    ...transition,
    ...positions[transition.id],
  })),
});

/**
 * Gives the nodes of a net their positions, which a text does not carry. The
 * last layout is kept: a change to the text that moves no node and no arc,
 * such as a rate or a metric, leaves every node where it is.
 */
export const createNetLayout = (layout: Layout = calculateGraphLayout) => {
  let last: { key: string; positions: Positions } | null = null;

  return async (net: SDCPN): Promise<SDCPN> => {
    const key = structureKeyOf(net);
    if (last?.key === key) {
      return withPositions(net, last.positions);
    }
    const positions = await layout(net, layoutNodeDimensions);
    last = { key, positions };
    return withPositions(net, positions);
  };
};

/** Writes `next` over the whole of `draft`, the document of a handle. */
export const replaceNet = (draft: SDCPN, next: SDCPN): void => {
  for (const key of Object.keys(draft)) {
    if (!(key in next)) {
      Reflect.deleteProperty(draft, key);
    }
  }
  Object.assign(draft, next);
};
