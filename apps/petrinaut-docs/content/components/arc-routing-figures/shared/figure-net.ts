/**
 * The net of a figure: a few nodes and the arcs between them, routed by
 * Petrinaut Core as the canvas routes the arcs of a net.
 */

import {
  type ArcEnd,
  type ArcLine,
  type ArcRoutingSettings,
  classicNodeDimensions,
  getArcLine,
  type OutlineNode,
  placeArcEnds,
  type PlacedArc,
  type Point,
} from "@hashintel/petrinaut-core";

export type FigureNode = {
  id: string;
  /** A `point` is no node: an arc ends on it, as it does on the pointer. */
  kind: "place" | "transition" | "point";
  label: string;
  position: Point;
  /** Whether the reader can move it. */
  movable: boolean;
};

export type FigureArc = { id: string; from: string; to: string };

export type RoutedFigureArc = {
  id: string;
  /** Where routing put the two ends of the arc. */
  placed: PlacedArc;
  line: ArcLine;
};

/** The outline of a place, a circle, or of a transition, a box. */
export const outlineOf = (
  kind: "place" | "transition",
  position: Point,
): OutlineNode => {
  const { width, height } = classicNodeDimensions[kind];
  return {
    position,
    width,
    height,
    cornerRadius: kind === "place" ? Math.min(width, height) / 2 : 0,
  };
};

/** What an arc ends at: the outline of a node, or a point with no normal. */
const arcEndOf = ({ kind, position }: FigureNode): ArcEnd =>
  kind === "point"
    ? { point: position, normal: { x: 0, y: 0 } }
    : outlineOf(kind, position);

/** The arcs of a net with both their ends placed, and the line of each. */
export const routeNet = (
  nodes: readonly FigureNode[],
  arcs: readonly FigureArc[],
  settings: ArcRoutingSettings,
): RoutedFigureArc[] => {
  // One object per node: routing tells the nodes of its arcs apart by it.
  const ends = new Map(nodes.map((node) => [node.id, arcEndOf(node)]));
  const joined = arcs.flatMap((arc) => {
    const source = ends.get(arc.from);
    const target = ends.get(arc.to);
    return source && target ? [{ arc, source, target }] : [];
  });
  const { placed } = placeArcEnds(
    joined.map(({ arc, source, target }) => ({
      source,
      target,
      paired: arcs.some(
        (other) => other.from === arc.to && other.to === arc.from,
      ),
    })),
    settings,
  );
  return joined.flatMap(({ arc }, index) => {
    const placedArc = placed[index];
    return placedArc
      ? [
          {
            id: arc.id,
            placed: placedArc,
            line: getArcLine(placedArc, settings),
          },
        ]
      : [];
  });
};

const number = (value: number): string => String(Math.round(value * 10) / 10);

const at = ({ x, y }: Point): string => `${number(x)},${number(y)}`;

const headLength = 9;
const headHalfWidth = 4.5;

/** The line of an arc as path data, up to the back of its head. */
export const linePath = ({ curve, tip, arrival }: ArcLine): string => {
  const back = {
    x: tip.x - arrival.x * headLength,
    y: tip.y - arrival.y * headLength,
  };
  return `M${at(curve.start)}C${at(curve.firstControl)} ${at(curve.lastControl)} ${at(curve.end)}L${at(back)}`;
};

/** The head of an arc as path data: a triangle with its point on the tip. */
export const headPath = ({ tip, arrival }: ArcLine): string => {
  const back = {
    x: tip.x - arrival.x * headLength,
    y: tip.y - arrival.y * headLength,
  };
  const across = {
    x: -arrival.y * headHalfWidth,
    y: arrival.x * headHalfWidth,
  };
  return `M${at(tip)}L${at({ x: back.x + across.x, y: back.y + across.y })}L${at({ x: back.x - across.x, y: back.y - across.y })}Z`;
};
