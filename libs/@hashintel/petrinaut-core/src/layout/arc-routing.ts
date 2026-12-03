/**
 * Where the arcs of a net meet their nodes, and the line each one follows:
 * arc-routing.mdx.
 */

import {
  type NodeEnd,
  placeNodeEnds,
  type SideEnd,
} from "./arc-routing/place-node-ends";
import {
  arcEndAt,
  type PlacedArc,
  type PlacedArcEnd,
  samePlacedEnd,
} from "./arc-routing/placed-arc";
import { turnSideEnds } from "./arc-routing/turn-side-ends";
import { type ArcEnd, type OutlineNode, sameEnd } from "./outline";

import type { ArcRoutingSettings } from "./arc-routing/settings";
import type { Point } from "./geometry";

export {
  type ArcCurve,
  arcLastStretch,
  type ArcLine,
  arcTipGap,
  getArcLine,
} from "./arc-routing/arc-line";
export {
  arcEndAt,
  type PlacedArc,
  type PlacedArcEnd,
} from "./arc-routing/placed-arc";
export {
  type ArcRoutingSettings,
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
  resolveArcRoutingSettings,
} from "./arc-routing/settings";

/**
 * An arc to route. Every arc at one node names that node by one object, and
 * a node that did not move is the object it was in the routing before: both
 * are how routing tells the nodes apart and what it can keep.
 */
export type RoutedArc = {
  /** What the arc leaves. */
  source: ArcEnd;
  /** What the arc arrives at. */
  target: ArcEnd;
  /** Whether an arc runs the other way between the same two nodes. */
  paired: boolean;
};

/** One side of a node: its ends on the outline, and the same ends turned. */
type RoutedSide = {
  sideEnds: SideEnd[];
  /** Where the arc of each end meets its other node. */
  otherPoints: Point[];
  placedEnds: PlacedArcEnd[];
};

type RoutedNode = { ends: NodeEnd[]; sides: RoutedSide[] };

export type ArcPlacements = {
  /**
   * Both ends of each arc, in the order the arcs were given. An arc that
   * draws as it did in the routing before keeps its object.
   */
  placed: readonly PlacedArc[];
  /** What the next routing compares itself with. */
  arcs: readonly RoutedArc[];
  settings: ArcRoutingSettings;
  nodes: ReadonlyMap<OutlineNode, RoutedNode>;
};

/**
 * A number for each end of each arc of a list: the ends of arc `n` are `2n`,
 * where it leaves, and `2n + 1`, where it arrives.
 */
const endNumber = (arc: number, leaves: boolean): number =>
  2 * arc + (leaves ? 0 : 1);

const sameArcs = (
  left: readonly RoutedArc[],
  right: readonly RoutedArc[],
): boolean =>
  left.length === right.length &&
  left.every((arc, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      arc.paired === other.paired &&
      sameEnd(arc.source, other.source) &&
      sameEnd(arc.target, other.target)
    );
  });

const sameNodeEnds = (
  left: readonly NodeEnd[],
  right: readonly NodeEnd[],
): boolean =>
  left.length === right.length &&
  left.every((end, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      end.arc === other.arc &&
      end.leaves === other.leaves &&
      end.paired === other.paired &&
      sameEnd(end.other, other.other)
    );
  });

const samePoints = (left: readonly Point[], right: readonly Point[]): boolean =>
  left.length === right.length &&
  left.every((point, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      (point === other || (point.x === other.x && point.y === other.y))
    );
  });

/**
 * Places both ends of every arc: the point where it meets its node, and the
 * direction it leaves in.
 *
 * An end at a fixed point stays on it. The ends at the outline of a node are
 * placed together, in two steps:
 *
 * 1. Each end takes a side of its node and a point on that side:
 *    `placeNodeEnds`.
 * 2. The ends of each side turn towards where their arcs go, and fan out:
 *    `turnSideEnds`.
 *
 * `previous` is the result for the net as it was. A node is placed again
 * only if it or a node across one of its arcs moved, and a side is turned
 * again only if one of its arcs meets its other node at a new point.
 */
export const placeArcEnds = (
  arcs: readonly RoutedArc[],
  settings: ArcRoutingSettings,
  previous?: ArcPlacements,
): ArcPlacements => {
  // Other settings place every end anew.
  const before = previous?.settings === settings ? previous : undefined;
  if (before && sameArcs(before.arcs, arcs)) {
    return before;
  }

  const endsAt = new Map<OutlineNode, NodeEnd[]>();
  // Where each end meets its node or its point, by `endNumber`.
  const meetingPoints: Point[] = [];
  const addEnd = (at: ArcEnd, end: NodeEnd): void => {
    if ("point" in at) {
      meetingPoints[endNumber(end.arc, end.leaves)] = at.point;
      return;
    }
    const ends = endsAt.get(at);
    if (ends) {
      ends.push(end);
    } else {
      endsAt.set(at, [end]);
    }
  };
  arcs.forEach(({ source, target, paired }, arc) => {
    addEnd(source, { arc, leaves: true, paired, other: target });
    addEnd(target, { arc, leaves: false, paired, other: source });
  });

  // Step 1, for every node before any side turns: an end turns towards the
  // point its arc takes at the other node.
  const sideEndsAt = new Map<OutlineNode, SideEnd[][]>();
  for (const [node, ends] of endsAt) {
    const was = before?.nodes.get(node);
    const sideEndsBySide =
      was && sameNodeEnds(was.ends, ends)
        ? was.sides.map((side) => side.sideEnds)
        : placeNodeEnds(node, ends, settings);
    sideEndsAt.set(node, sideEndsBySide);
    for (const { end, point } of sideEndsBySide.flat()) {
      meetingPoints[endNumber(end.arc, end.leaves)] = point;
    }
  }

  // Step 2.
  const nodes = new Map<OutlineNode, RoutedNode>();
  // The placed end of each end at an outline, by `endNumber`.
  const placedEnds: PlacedArcEnd[] = [];
  for (const [node, ends] of endsAt) {
    const was = before?.nodes.get(node);
    const sides = (sideEndsAt.get(node) ?? []).map(
      (sideEnds, index): RoutedSide => {
        const otherPoints = sideEnds.map(
          ({ end, point }) =>
            meetingPoints[endNumber(end.arc, !end.leaves)] ?? point,
        );
        const wasSide = was?.sides[index];
        return wasSide?.sideEnds === sideEnds &&
          samePoints(wasSide.otherPoints, otherPoints)
          ? wasSide
          : {
              sideEnds,
              otherPoints,
              placedEnds: turnSideEnds(sideEnds, otherPoints, settings),
            };
      },
    );
    nodes.set(node, { ends, sides });
    for (const side of sides) {
      side.sideEnds.forEach(({ end }, rank) => {
        const placedEnd = side.placedEnds[rank];
        if (placedEnd) {
          placedEnds[endNumber(end.arc, end.leaves)] = placedEnd;
        }
      });
    }
  }

  const placedEndOf = (at: ArcEnd, arc: number, leaves: boolean) => {
    if ("point" in at) {
      return arcEndAt(at);
    }
    const placedEnd = placedEnds[endNumber(arc, leaves)];
    if (!placedEnd) {
      throw new Error("An arc end at the outline of a node was not placed");
    }
    return placedEnd;
  };
  const placed = arcs.map(({ source, target, paired }, arc): PlacedArc => {
    const was = before?.placed[arc];
    const placedArc = {
      source: placedEndOf(source, arc, true),
      target: placedEndOf(target, arc, false),
      paired,
    };
    return was &&
      was.paired === paired &&
      samePlacedEnd(was.source, placedArc.source) &&
      samePlacedEnd(was.target, placedArc.target)
      ? was
      : placedArc;
  });

  return { placed, arcs, settings, nodes };
};
