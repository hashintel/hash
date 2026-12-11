/**
 * The arcs of a scene as shapes to draw. An arc that draws as it did in the
 * scene before keeps its shape object, and the list is kept when every arc
 * does: arc-layer.mdx.
 */

import {
  type ArcPlacements,
  type ArcRoutingSettings,
  type FixedEndpoint,
  type OutlineNode,
  placeArcEnds,
  type PlacedArc,
  type RoutedArc,
} from "@hashintel/petrinaut-core";

import { sameItems } from "../../../../use-stable-items";
import { arcHeadPath } from "../arc-head";
import { curvePath, getOutlineNode, pathPoint } from "../shared/outline-arcs";
import { type ArcGeometry, arcGeometry } from "./arc-shapes/arc-geometry";
import { joinedPairs } from "./arc-shapes/joined-pairs";

import type {
  CanvasArc,
  CanvasNode,
  CanvasScene,
} from "../../../../canvas-scene";

/**
 * Where an arc that ends at a component port meets the port's pin. An end
 * that is no port is `null`, and so is a pin that is not measured yet.
 */
export type PortEnd = {
  source: FixedEndpoint | null;
  target: FixedEndpoint | null;
};

/** The arcs that end at a component port, by arc id. */
export type PortEnds = ReadonlyMap<string, PortEnd>;

export type ArcShape = Pick<
  CanvasArc,
  | "id"
  | "kind"
  | "weight"
  | "color"
  | "selected"
  | "focus"
  | "transitionId"
  | "sourceId"
  | "targetId"
> & {
  /**
   * Where the arc meets its two ends, among the other arcs of its nodes. The
   * same object for as long as the arc follows the same line.
   */
  placed: PlacedArc;
  geometry: ArcGeometry;
  /**
   * The line up to the arrowhead, the whole line, which runs on a little
   * under the head or the mark, the round end of the whole line, and the
   * arrowhead. The round end is a stroke of no length, which round caps draw
   * as a circle: a cap on the line itself would round its start as well.
   */
  paths: { shaft: string; line: string; lineCap: string; head: string };
  /**
   * Whether the arc draws its own strokes. An arc at rest does not: the arcs
   * at rest of one colour are drawn together, in the paths of their run.
   */
  alone: boolean;
};

export type ArcShapes = {
  /** One shape per arc that has both its ends, in the order of the scene. */
  list: ArcShape[];
  byId: ReadonlyMap<string, ArcShape>;
  /** The outline of each node that has one, by node id. */
  outlines: ReadonlyMap<string, OutlineNode>;
  /** Where every arc meets its nodes, which the next scene is routed from. */
  placements: ArcPlacements;
};

const sameOutline = (left: OutlineNode, right: OutlineNode): boolean =>
  left.position.x === right.position.x &&
  left.position.y === right.position.y &&
  left.width === right.width &&
  left.height === right.height &&
  left.cornerRadius === right.cornerRadius;

/** The outline of each node that has one, the previous object where it is the same. */
const outlinesOf = (
  nodes: readonly CanvasNode[],
  previous: ReadonlyMap<string, OutlineNode> | undefined,
): Map<string, OutlineNode> => {
  const outlines = new Map<string, OutlineNode>();
  for (const node of nodes) {
    const outline = getOutlineNode(node);
    if (outline) {
      const was = previous?.get(node.id);
      outlines.set(node.id, was && sameOutline(was, outline) ? was : outline);
    }
  }
  return outlines;
};

/** What a shape has of its curve alone: an arc that only changes colour keeps it. */
type ArcCurveShape = Pick<ArcShape, "placed" | "geometry" | "paths">;

const curveOf = (
  placed: PlacedArc,
  routing: ArcRoutingSettings,
): ArcCurveShape => {
  const geometry = arcGeometry(placed, routing);
  const shaft = curvePath(geometry.curve);
  return {
    placed,
    geometry,
    paths: {
      shaft,
      line: `${shaft}L${pathPoint(geometry.lineEnd)}`,
      lineCap: `M${pathPoint(geometry.lineEnd)}h0`,
      head: arcHeadPath(geometry.tip, geometry.arrival),
    },
  };
};

const toShape = (
  arc: CanvasArc,
  { placed, geometry, paths }: ArcCurveShape,
  alone: boolean,
): ArcShape => ({
  id: arc.id,
  kind: arc.kind,
  weight: arc.weight,
  color: arc.color,
  selected: arc.selected,
  focus: arc.focus,
  transitionId: arc.transitionId,
  sourceId: arc.sourceId,
  targetId: arc.targetId,
  placed,
  geometry,
  paths,
  alone,
});

/**
 * The nodes that are being dragged, and the nodes that share an arc with
 * one. The ends at a node are placed together, so an arc at either kind can
 * follow a new line on every frame of the drag.
 */
const nodesNearDrag = ({
  nodes,
  arcs,
}: Pick<CanvasScene, "nodes" | "arcs">): ReadonlySet<string> => {
  const dragged = new Set<string>();
  for (const node of nodes) {
    if (node.dragging) {
      dragged.add(node.id);
    }
  }
  if (dragged.size === 0) {
    return dragged;
  }
  const near = new Set(dragged);
  for (const arc of arcs) {
    if (dragged.has(arc.sourceId)) {
      near.add(arc.targetId);
    }
    if (dragged.has(arc.targetId)) {
      near.add(arc.sourceId);
    }
  }
  return near;
};

/**
 * The shapes of a scene's arcs. `leavingFocus` names the arcs that had a
 * focus role until a moment ago, and `routing` is how the arcs of a node
 * share its outline. arc-layer.mdx lists when an arc is `alone`.
 */
export const arcShapes = (
  scene: Pick<CanvasScene, "nodes" | "arcs">,
  portEnds: PortEnds,
  leavingFocus: ReadonlySet<string>,
  routing: ArcRoutingSettings,
  previous?: ArcShapes,
): ArcShapes => {
  const outlines = outlinesOf(scene.nodes, previous?.outlines);
  const hasArc = joinedPairs(scene.arcs);

  // The arcs that have both their ends, and what routing needs of each.
  const drawn: CanvasArc[] = [];
  const routed: RoutedArc[] = [];
  for (const arc of scene.arcs) {
    const source = arc.sourcePortId
      ? portEnds.get(arc.id)?.source
      : outlines.get(arc.sourceId);
    const target = arc.targetPortId
      ? portEnds.get(arc.id)?.target
      : outlines.get(arc.targetId);
    // Left out: an arc whose node is missing, or whose pin is not measured.
    if (source && target) {
      drawn.push(arc);
      routed.push({
        source,
        target,
        paired: hasArc(arc.targetId, arc.sourceId),
      });
    }
  }
  const placements = placeArcEnds(routed, routing, previous?.placements);

  const nearDrag = nodesNearDrag(scene);
  const byId = new Map<string, ArcShape>();
  const list: ArcShape[] = [];
  drawn.forEach((arc, index) => {
    const placed = placements.placed[index];
    if (!placed) {
      return;
    }
    const alone =
      arc.kind !== "standard" ||
      arc.focus !== "none" ||
      arc.selected ||
      arc.sourcePortId !== null ||
      arc.targetPortId !== null ||
      leavingFocus.has(arc.id) ||
      nearDrag.has(arc.sourceId) ||
      nearDrag.has(arc.targetId);
    const was = previous?.byId.get(arc.id);
    const sameCurve = was?.placed === placed;
    const kept =
      sameCurve &&
      was.kind === arc.kind &&
      was.weight === arc.weight &&
      was.color === arc.color &&
      was.selected === arc.selected &&
      was.focus === arc.focus &&
      was.alone === alone;

    const shape = kept
      ? was
      : toShape(arc, sameCurve ? was : curveOf(placed, routing), alone);
    byId.set(arc.id, shape);
    list.push(shape);
  });

  const sameList = previous !== undefined && sameItems(previous.list, list);

  return {
    list: sameList ? previous.list : list,
    byId,
    outlines,
    placements,
  };
};
