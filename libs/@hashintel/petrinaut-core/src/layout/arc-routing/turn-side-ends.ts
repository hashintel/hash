import { neverFalling } from "./never-falling";
import { angleOnSide } from "./node-sides";

import type { Point } from "../geometry";
import type { SideEnd } from "./place-node-ends";
import type { PlacedArcEnd } from "./placed-arc";
import type { ArcRoutingSettings } from "./settings";

/**
 * How far the outermost end of a side turns outwards at full `fan`, in
 * radians. An end between the middle and there turns in proportion.
 */
const widestFan = Math.PI / 4;

/**
 * How far each end of a two-way pair turns away from the other arc of the
 * pair, in radians for each unit of `stagger`.
 */
const pairTurn = (5 * Math.PI) / 180;

/** The angle from one direction to another, clockwise on screen. */
const angleBetween = (from: Point, to: Point): number =>
  Math.atan2(from.x * to.y - from.y * to.x, from.x * to.x + from.y * to.y);

const turned = ({ x, y }: Point, angle: number): Point => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};

/**
 * Turns the ends of one side of a node away from the outline's normal.
 * `sideEnds` are the ends of the side in clockwise order, and `otherPoints`
 * is where the arc of each meets its other node.
 *
 * Each end turns towards the other end of its arc by `lean`, and outwards
 * from the middle of the side by `fan`. An end of a two-way pair also turns
 * away from the other arc of the pair by `stagger`, so each arc of the pair
 * bows to its own left. The three amounts add up to `maxTurn` at most. Two
 * neighbours never turn towards each other: where they would, both take the
 * direction between the two.
 */
export const turnSideEnds = (
  sideEnds: readonly SideEnd[],
  otherPoints: readonly Point[],
  {
    lean,
    fan,
    maxTurn,
    stagger,
  }: Pick<ArcRoutingSettings, "lean" | "fan" | "maxTurn" | "stagger">,
): PlacedArcEnd[] => {
  const mostTurn = (maxTurn * Math.PI) / 180;
  const withinMost = (turn: number): number =>
    Math.max(-mostTurn, Math.min(mostTurn, turn));

  // Headings are angles on the page, from straight out of the side. They
  // are not turns from the normal, because a round outline already turns
  // its normal from one end of a side to the other.
  const normalHeadings = sideEnds.map((sideEnd) =>
    angleOnSide(sideEnd.side, sideEnd.normal),
  );
  const wishedHeadings = sideEnds.map((sideEnd, rank) => {
    const other = otherPoints[rank] ?? sideEnd.point;
    const pull = angleBetween(sideEnd.normal, {
      x: other.x - sideEnd.point.x,
      y: other.y - sideEnd.point.y,
    });
    const spread =
      sideEnd.halfSide > 0
        ? (widestFan * sideEnd.fromMiddle) / sideEnd.halfSide
        : 0;
    // The arc of a pair that leaves comes before the one that arrives, so
    // the two turn apart: the first against the clock, the second with it.
    const apart = sideEnd.end.paired
      ? (sideEnd.end.leaves ? -1 : 1) * stagger * pairTurn
      : 0;
    return (
      (normalHeadings[rank] ?? 0) +
      withinMost(lean * pull + fan * spread + apart)
    );
  });
  const headings = neverFalling(wishedHeadings);

  return sideEnds.map((sideEnd, rank) => {
    const normalHeading = normalHeadings[rank] ?? 0;
    const turn = withinMost((headings[rank] ?? normalHeading) - normalHeading);
    return {
      point: sideEnd.point,
      normal: sideEnd.normal,
      direction: turn === 0 ? sideEnd.normal : turned(sideEnd.normal, turn),
      fromMiddle: sideEnd.fromMiddle,
    };
  });
};
