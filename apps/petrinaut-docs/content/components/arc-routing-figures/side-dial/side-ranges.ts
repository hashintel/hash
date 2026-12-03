/**
 * Which side of a node an arc takes, for every bearing of its other end.
 * Routing is asked, bearing by bearing, so the dial shows what routing does.
 */

import {
  type ArcRoutingSettings,
  type OutlineNode,
  placeArcEnds,
  type Point,
} from "@hashintel/petrinaut-core";

export const sides = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof sides)[number];

/**
 * The side of `node` that a lone end at `point` is on. A lone end is in the
 * middle of its side: straight above, below or beside the centre.
 */
const sideAt = (node: OutlineNode, point: Point): Side => {
  const across = (point.x - node.position.x) / node.width;
  const down = (point.y - node.position.y) / node.height;
  if (Math.abs(across) > Math.abs(down)) {
    return across > 0 ? "right" : "left";
  }
  return down > 0 ? "bottom" : "top";
};

/** The side an arc takes at `node` when its other end is the point `other`. */
export const sideTaken = (
  node: OutlineNode,
  other: Point,
  arrives: boolean,
  settings: ArcRoutingSettings,
): Side => {
  const otherEnd = { point: other, normal: { x: 0, y: 0 } };
  const [placed] = placeArcEnds(
    [
      arrives
        ? { source: otherEnd, target: node, paired: false }
        : { source: node, target: otherEnd, paired: false },
    ],
    settings,
  ).placed;
  const end = arrives ? placed?.target : placed?.source;
  return sideAt(node, end?.point ?? other);
};

/** The bearings one side is taken from, in degrees clockwise from the right. */
export type SideRange = { side: Side; from: number; to: number };

/** How far from the node the other end is put: only its bearing counts. */
const far = 1000;

/**
 * The ranges of bearings around `node`, in order from straight right. A side
 * that is taken from both sides of that bearing has a range at each end of
 * the list.
 */
export const sideRanges = (
  node: OutlineNode,
  arrives: boolean,
  settings: ArcRoutingSettings,
): SideRange[] => {
  const ranges: SideRange[] = [];
  for (let degree = 0; degree < 360; degree += 1) {
    const bearing = (degree * Math.PI) / 180;
    const side = sideTaken(
      node,
      {
        x: node.position.x + Math.cos(bearing) * far,
        y: node.position.y + Math.sin(bearing) * far,
      },
      arrives,
      settings,
    );
    const last = ranges.at(-1);
    if (last?.side === side) {
      last.to = degree + 0.5;
    } else {
      ranges.push({ side, from: degree - 0.5, to: degree + 0.5 });
    }
  }
  return ranges;
};

/** How many degrees of bearings a side is taken from. */
export const degreesOf = (ranges: readonly SideRange[], side: Side): number =>
  ranges
    .filter((range) => range.side === side)
    .reduce((total, { from, to }) => total + to - from, 0);

const onRing = (center: Point, radius: number, degree: number): string => {
  const bearing = (degree * Math.PI) / 180;
  const x = center.x + Math.cos(bearing) * radius;
  const y = center.y + Math.sin(bearing) * radius;
  return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
};

/** A range as path data: a piece of a ring about `center`. */
export const ringPath = (
  center: Point,
  inner: number,
  outer: number,
  { from, to }: SideRange,
): string => {
  const large = to - from > 180 ? 1 : 0;
  return `M${onRing(center, outer, from)}A${outer},${outer} 0 ${large} 1 ${onRing(center, outer, to)}L${onRing(center, inner, to)}A${inner},${inner} 0 ${large} 0 ${onRing(center, inner, from)}Z`;
};
