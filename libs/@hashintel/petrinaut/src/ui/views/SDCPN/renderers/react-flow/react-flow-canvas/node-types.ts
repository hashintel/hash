/**
 * The component that draws each kind of node, for the compact cards and for
 * the classic shapes. Every component here follows the rule of `node-fade.ts`
 * for what it draws: `faded-node-parts.test.tsx` renders each one.
 */

import { ClassicPlaceNode } from "./classic-place-node";
import { ClassicTransitionNode } from "./classic-transition-node";
import { ComponentInstanceNode } from "./component-instance-node";
import { GroupNode } from "./group-node";
import { PlaceNode } from "./place-node";
import { TransitionNode } from "./transition-node";

import type { nodeTypeOfKind } from "./react-flow-types";
import type { NodeProps } from "@xyflow/react";

/** One component per node type: a kind with none fails to compile. */
type NodeComponents = Record<
  (typeof nodeTypeOfKind)[keyof typeof nodeTypeOfKind],
  // Each component narrows the props to its own node type.
  React.ComponentType<NodeProps<never>>
>;

export const compactNodeTypes = {
  place: PlaceNode,
  transition: TransitionNode,
  componentInstance: ComponentInstanceNode,
  elementGroup: GroupNode,
} satisfies NodeComponents;

export const classicNodeTypes = {
  place: ClassicPlaceNode,
  transition: ClassicTransitionNode,
  componentInstance: ComponentInstanceNode,
  elementGroup: GroupNode,
} satisfies NodeComponents;
