import {
  type ArcCurve,
  type ArcEnd,
  arcEndAt,
  type ArcLine,
  type FixedEndpoint,
  getArcLine,
  getOutlineAttachment,
  type OutlineNode,
} from "@hashintel/petrinaut-core";

import type { CanvasNode, CanvasPoint } from "../../../../canvas-scene";
import type { Position } from "@xyflow/react";

// Keyed by React Flow's side names, so this module needs only its types.
const sideNormals: Record<`${Position}`, CanvasPoint> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

/**
 * A point an arc ends at rather than an outline: a component port's handle,
 * which the arc leaves along the side it sits on, or the pointer, which has
 * none.
 */
export const fixedEndpoint = (
  x: number,
  y: number,
  side?: Position,
): FixedEndpoint => ({
  point: { x, y },
  normal: side ? sideNormals[side] : { x: 0, y: 0 },
});

export const getOutlineNode = (node: CanvasNode): OutlineNode | null =>
  node.kind === "componentInstance"
    ? null
    : {
        position: node.position,
        width: node.width,
        height: node.height,
        cornerRadius:
          node.kind === "place" ? Math.min(node.width, node.height) / 2 : 0,
      };

const centerOf = (end: ArcEnd): CanvasPoint =>
  "position" in end ? end.position : end.point;

const attach = (end: ArcEnd, direction: CanvasPoint): FixedEndpoint =>
  "position" in end ? getOutlineAttachment(end, direction) : end;

/**
 * The line of an arc that is being drawn. It knows nothing of the arcs at
 * its nodes: it leaves an outline where the line between the two centres
 * crosses it, along the normal there, and arrives the same way. A fixed end
 * is left or reached along its own normal, and an end with no normal is the
 * pointer, which the arc runs straight at.
 *
 * An arc of the net is placed among its neighbours by `placeArcEnds`
 * instead, so an arc moves to its point at each node when it is dropped.
 */
export const getArcPreviewLine = (source: ArcEnd, target: ArcEnd): ArcLine => {
  const sourceCenter = centerOf(source);
  const targetCenter = centerOf(target);
  const direction = {
    x: targetCenter.x - sourceCenter.x,
    y: targetCenter.y - sourceCenter.y,
  };
  if (direction.x === 0 && direction.y === 0) {
    direction.x = 1;
  }
  return getArcLine(
    {
      source: arcEndAt(attach(source, direction)),
      target: arcEndAt(
        attach(target, { x: 0 - direction.x, y: 0 - direction.y }),
      ),
      paired: false,
    },
    { stagger: 0 },
  );
};

/**
 * A number of path data to a hundredth of a unit. A net's arcs are written
 * out together, and the digits past that are most of what they would write.
 */
const rounded = (value: number): number => Math.round(value * 100) / 100;

/** A point as path data. */
export const pathPoint = ({ x, y }: CanvasPoint): string =>
  `${rounded(x)},${rounded(y)}`;

/** A curve as path data. */
export const curvePath = ({
  start,
  firstControl,
  lastControl,
  end,
}: ArcCurve): string =>
  `M${pathPoint(start)}C${pathPoint(firstControl)} ${pathPoint(lastControl)} ${pathPoint(end)}`;
