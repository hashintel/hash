import {
  getArcEndpointNodeId,
  type InputArc,
  type OutputArc,
  type SDCPN,
} from "@hashintel/petrinaut-core";

export type ThumbnailPoint = { x: number; y: number };

export type ThumbnailSegment = {
  from: ThumbnailPoint;
  to: ThumbnailPoint;
};

/** A net drawn small: where its nodes and arcs fall inside the frame. */
export type Thumbnail = {
  places: ThumbnailPoint[];
  transitions: ThumbnailPoint[];
  components: ThumbnailPoint[];
  arcs: ThumbnailSegment[];
  /** How large to draw a node, smaller as the net holds more of them. */
  nodeSize: number;
};

export type ThumbnailFrame = {
  width: number;
  height: number;
  /** The margin kept free around the net. */
  inset: number;
};

/** A thumbnail is a texture past this many nodes, so the rest are not drawn. */
const mostNodes = 160;
const mostArcs = 320;

type Positioned = { id: string; x: number; y: number };

const positioned = <Node extends Positioned>(nodes: readonly Node[]): Node[] =>
  nodes.filter((node) => Number.isFinite(node.x) && Number.isFinite(node.y));

const rounded = (value: number): number => Math.round(value * 10) / 10;

/**
 * The node an arc touches besides its transition: a place, or the component
 * instance whose port it uses. Undefined for an arc that names neither, which
 * a net saved by another version may hold and which is then not drawn.
 */
const nodeOf = (arc: InputArc | OutputArc): string | undefined =>
  arc.endpoint === undefined ? arc.placeId : getArcEndpointNodeId(arc.endpoint);

const nodeSizeFor = (count: number): number => {
  if (count <= 6) {
    return 3.2;
  }
  if (count <= 16) {
    return 2.6;
  }
  return count <= 40 ? 2 : 1.5;
};

/**
 * The net of `definition` laid into `frame`: its places, transitions and
 * component instances at their canvas positions, scaled to fit and centred,
 * and one segment per arc. A net without nodes gives an empty thumbnail.
 */
export const thumbnailOf = (
  definition: SDCPN,
  frame: ThumbnailFrame,
): Thumbnail => {
  const places = positioned(definition.places).slice(0, mostNodes);
  const transitions = positioned(definition.transitions).slice(0, mostNodes);
  const components = positioned(definition.componentInstances ?? []).slice(
    0,
    mostNodes,
  );
  const nodes = [...places, ...transitions, ...components];
  if (nodes.length === 0) {
    return {
      places: [],
      transitions: [],
      components: [],
      arcs: [],
      nodeSize: nodeSizeFor(0),
    };
  }

  const left = Math.min(...nodes.map((node) => node.x));
  const right = Math.max(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  const bottom = Math.max(...nodes.map((node) => node.y));
  const room = {
    width: frame.width - 2 * frame.inset,
    height: frame.height - 2 * frame.inset,
  };
  // A net on one line, or of one node, has no span to scale by.
  const scale = Math.min(
    right > left ? room.width / (right - left) : Number.POSITIVE_INFINITY,
    bottom > top ? room.height / (bottom - top) : Number.POSITIVE_INFINITY,
  );
  const fit = Number.isFinite(scale) ? scale : 0;
  const offset = {
    x: frame.inset + (room.width - (right - left) * fit) / 2,
    y: frame.inset + (room.height - (bottom - top) * fit) / 2,
  };
  const place = (node: Positioned): ThumbnailPoint => ({
    x: rounded(offset.x + (node.x - left) * fit),
    y: rounded(offset.y + (node.y - top) * fit),
  });

  const placed = new Map(nodes.map((node) => [node.id, place(node)]));
  const arcs: ThumbnailSegment[] = [];
  for (const transition of transitions) {
    const at = placed.get(transition.id);
    for (const arc of [...transition.inputArcs, ...transition.outputArcs]) {
      const node = nodeOf(arc);
      const end = node === undefined ? undefined : placed.get(node);
      if (at !== undefined && end !== undefined && arcs.length < mostArcs) {
        arcs.push({ from: at, to: end });
      }
    }
  }

  return {
    places: places.map(place),
    transitions: transitions.map(place),
    components: components.map(place),
    arcs,
    nodeSize: nodeSizeFor(nodes.length),
  };
};
