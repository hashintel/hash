import {
  renameEntityId,
  takenEntityIds,
  uniqueEntityId,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/** The gap between two copies, in canvas units. */
const gap = 400;

/**
 * `copies` copies of a net laid out in a grid as one net, for measuring the
 * editor on nets larger than the examples. Places and transitions are copied
 * with their arcs, each copy under ids of its own: `Queue` is `Queue2` in the
 * second copy, and the code of that copy reads it so. Types, equations,
 * parameters and scenarios are shared, and the scenarios keep referring to
 * the first copy.
 */
export const tileNet = (net: SDCPN, copies: number, columns = 3): SDCPN => {
  if (copies <= 1) {
    return net;
  }
  const nodes = [...net.places, ...net.transitions];
  const span = (values: number[]) =>
    Math.max(...values) - Math.min(...values) + gap;
  const width = span(nodes.map((node) => node.x));
  const height = span(nodes.map((node) => node.y));

  // Every id the tiled net holds so far: a copy takes none of them.
  const taken = takenEntityIds(net, null);
  /** The net with each place and transition under an id no copy has yet. */
  const renamed = (): SDCPN => {
    let copy = net;
    for (const [kind, items] of [
      ["place", net.places],
      ["transition", net.transitions],
    ] as const) {
      for (const { id } of items) {
        const to = uniqueEntityId(kind, id, taken);
        taken.add(to);
        copy = renameEntityId(copy, {
          kind,
          componentId: null,
          from: id,
          to,
        }).sdcpn;
      }
    }
    return copy;
  };

  const places: SDCPN["places"] = [];
  const transitions: SDCPN["transitions"] = [];
  for (let index = 0; index < copies; index++) {
    const offset = {
      x: (index % columns) * width,
      y: Math.floor(index / columns) * height,
    };
    const copy = index === 0 ? net : renamed();
    for (const place of copy.places) {
      places.push({
        ...place,
        x: place.x + offset.x,
        y: place.y + offset.y,
      });
    }
    for (const transition of copy.transitions) {
      transitions.push({
        ...transition,
        x: transition.x + offset.x,
        y: transition.y + offset.y,
      });
    }
  }

  return { ...net, places, transitions };
};
