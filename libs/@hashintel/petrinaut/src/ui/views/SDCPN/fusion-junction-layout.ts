/**
 * Where the junction of a fusion sits among the nodes it joins, and the way
 * its lines cross it: geometry over points and node boxes, apart from the
 * scene that draws the result.
 */

import type {
  CanvasFusionJunction,
  CanvasNode,
  CanvasPoint,
  CanvasSide,
} from "./canvas-scene";

/** What the layout reads of a node: a box centred on its position. */
type NodeBox = Pick<CanvasNode, "position" | "width" | "height">;

/** How far a junction keeps from the edge of a node it would sit on. */
const junctionClearance = 28;

/** A way out of one node can lead onto its neighbour, so the move repeats. */
const maxClearingPasses = 4;

/** How far past its nodes a junction sits when they are all on one side of it. */
const junctionLead = 72;

const rightward: CanvasPoint = { x: 1, y: 0 };

export const meanOf = (points: readonly CanvasPoint[]): CanvasPoint => ({
  x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
  y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
});

/** The middle of the side of a node a line attaches on. */
export const attachment = (node: NodeBox, side: CanvasSide): CanvasPoint => ({
  x: node.position.x + (side === "right" ? node.width : -node.width) / 2,
  y: node.position.y,
});

/**
 * How far from a node's centre a junction keeps: half the node's size plus
 * the clearance.
 */
const keepOut = (node: NodeBox) => ({
  x: node.width / 2 + junctionClearance,
  y: node.height / 2 + junctionClearance,
});

/**
 * A point moved off any node it lands on by the shortest way out, upward
 * where there is a choice.
 */
const clearOfNodes = (
  start: CanvasPoint,
  nodes: readonly NodeBox[],
): CanvasPoint => {
  let point = start;
  for (let pass = 0; pass < maxClearingPasses; pass++) {
    const { x, y } = point;
    const covering = nodes.find(
      (node) =>
        Math.abs(x - node.position.x) < keepOut(node).x &&
        Math.abs(y - node.position.y) < keepOut(node).y,
    );
    if (!covering) {
      break;
    }
    const edge = keepOut(covering);
    const offset = { x: x - covering.position.x, y: y - covering.position.y };
    const toSideEdge = edge.x - Math.abs(offset.x);
    const toTopOrBottomEdge = edge.y - Math.abs(offset.y);
    point =
      toTopOrBottomEdge <= toSideEdge
        ? { x, y: covering.position.y + (offset.y > 0 ? edge.y : -edge.y) }
        : { x: covering.position.x + (offset.x > 0 ? edge.x : -edge.x), y };
  }
  return point;
};

/**
 * Where a junction sits and the way its lines cross it. The junction sits
 * halfway from the points its lines leave nodes by to the points they reach
 * nodes at, and heads that way, so a line runs on through it.
 *
 * A line cannot run on to a point that lies behind where it left: it has to
 * turn back. Where some points lie ahead and some behind, the junction goes
 * between the ones a line reaches without turning back, and the lines to
 * the others come round. With one group alone it sits a step past the
 * group's outermost side, and its lines run level.
 */
export const layOutJunction = (
  /** Where lines leave nodes, on their right, to run into the dot. */
  departures: readonly CanvasPoint[],
  /** Where lines reach nodes, on their left, having run out of the dot. */
  arrivals: readonly CanvasPoint[],
  nodes: readonly NodeBox[],
): Pick<CanvasFusionJunction, "position" | "heading"> => {
  if (departures.length === 0 || arrivals.length === 0) {
    const points = [...departures, ...arrivals];
    const xs = points.map(({ x }) => x);
    return {
      position: clearOfNodes(
        {
          x:
            arrivals.length === 0
              ? Math.max(...xs) + junctionLead
              : Math.min(...xs) - junctionLead,
          y: meanOf(points).y,
        },
        nodes,
      ),
      heading: rightward,
    };
  }
  const lastDepartureX = Math.max(...departures.map(({ x }) => x));
  const firstArrivalX = Math.min(...arrivals.map(({ x }) => x));
  const arrivalsAhead = arrivals.filter(({ x }) => x > lastDepartureX);
  const departuresBehind = departures.filter(({ x }) => x < firstArrivalX);
  // The dot goes between the ends a line joins without turning back. With
  // none, every line turns back, and it goes between them all.
  const [origins, destinations] =
    arrivalsAhead.length > 0
      ? [departures, arrivalsAhead]
      : departuresBehind.length > 0
        ? [departuresBehind, arrivals]
        : [departures, arrivals];

  const from = meanOf(origins);
  const to = meanOf(destinations);
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    position: clearOfNodes(
      {
        // Across, halfway between the last origin and the first destination,
        // so the dot stands clear of both groups; down, halfway between
        // their middles.
        x:
          (Math.max(...origins.map(({ x }) => x)) +
            Math.min(...destinations.map(({ x }) => x))) /
          2,
        y: (from.y + to.y) / 2,
      },
      nodes,
    ),
    heading:
      distance === 0
        ? rightward
        : { x: (to.x - from.x) / distance, y: (to.y - from.y) / distance },
  };
};
