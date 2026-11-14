/**
 * React Flow's node and edge types for the canvas: the scene's nodes, arcs
 * and fusion links, plus the simulation frame state React Flow components
 * animate from.
 */

import type { SimulationFrameReader } from "../../../../../../react/simulation/context";
import type {
  CanvasArc,
  CanvasComponentInstanceNode,
  CanvasFusionJunction,
  CanvasFusionLink,
  CanvasLinkEndName,
  CanvasPlaceNode,
  CanvasPoint,
  CanvasTransitionNode,
} from "../../../canvas-scene";
import type { CanvasLinkItem } from "../../../use-canvas-interactions";
import type { CardBox } from "./fusion-path";
import type { OutlineNode } from "./shared/outline-arcs";
import type { Edge, Node } from "@xyflow/react";

export type TransitionFrameState = NonNullable<
  ReturnType<SimulationFrameReader["getTransitionState"]>
>;

export type PlaceNodeData = CanvasPlaceNode;

export type TransitionNodeData = CanvasTransitionNode;

export type ComponentInstanceNodeData = CanvasComponentInstanceNode;

export type PlaceNodeType = Node<PlaceNodeData, "place">;

export type TransitionNodeType = Node<TransitionNodeData, "transition">;

export type ComponentInstanceNodeType = Node<
  ComponentInstanceNodeData,
  "componentInstance"
>;

export type FusionJunctionNodeType = Node<
  CanvasFusionJunction,
  "fusionJunction"
>;

export type NodeType =
  | TransitionNodeType
  | PlaceNodeType
  | ComponentInstanceNodeType
  | FusionJunctionNodeType;

export type ArcData = Pick<
  CanvasArc,
  "kind" | "weight" | "focus" | "transitionId"
> & {
  /**
   * The outlines the arc attaches to. An end with none, at a component port,
   * attaches to the port's handle instead.
   */
  sourceOutline: OutlineNode | null;
  targetOutline: OutlineNode | null;
  /** Whether an arc runs the other way between the same two nodes. */
  hasReverseArc: boolean;
};

export type ArcEdgeType = Edge<ArcData, "default">;

export type FusionEdgeData = Pick<
  CanvasFusionLink,
  "fusionId" | "name" | "named" | "focus" | "severity" | "knot"
> & {
  /**
   * The end that is the fusion's junction, when the link runs to one, and
   * the way the line runs there.
   */
  junction: { end: CanvasLinkEndName; heading: CanvasPoint } | null;
  /**
   * The card each end is a pin of, `null` for an end that is a place or a
   * junction. A line that has to turn back at a pin comes round its card.
   */
  sourceCard: CardBox | null;
  targetCard: CardBox | null;
};

export type FusionEdgeType = Edge<FusionEdgeData, "fusion">;

export type CanvasEdgeType = ArcEdgeType | FusionEdgeType;

/** The fusion a junction stands for. */
export const junctionItemOf = (
  node: FusionJunctionNodeType,
): CanvasLinkItem => ({
  type: "fusion",
  id: node.data.fusionId,
});

/** The item an edge draws: an arc, or the fusion one of whose links it is. */
export const linkItemOf = (edge: CanvasEdgeType): CanvasLinkItem =>
  edge.type === "fusion" && edge.data
    ? { type: "fusion", id: edge.data.fusionId }
    : { type: "arc", id: edge.id };
