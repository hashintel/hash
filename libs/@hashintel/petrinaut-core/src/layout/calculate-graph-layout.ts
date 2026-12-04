import ELK from "elkjs";

import {
  getArcEndpoint,
  getArcEndpointNodeId,
} from "../document/arc-endpoints";
import { createUserKeyedRecord } from "../validation/record-keys";

import type { SDCPN } from "../types/sdcpn";
import type { ElkNode } from "elkjs";

/**
 * @see https://eclipse.dev/elk/documentation/tooldevelopers
 * @see https://rtsys.informatik.uni-kiel.de/elklive/json.html for JSON playground
 */
let elk: InstanceType<typeof ELK> | undefined;

/**
 * ELK starts on first use rather than when this module loads, so that importing the package doesn't start it.
 * Starting it sets `Error.stackTraceLimit`, which some sandboxes (such as Temporal's workflow sandbox) forbid.
 */
const getElk = () => {
  elk ??= new ELK();
  return elk;
};

const graphPadding = 30;

/**
 * @see https://eclipse.dev/elk/reference.html
 */
const elkLayoutOptions: ElkNode["layoutOptions"] = {
  "elk.algorithm": "layered",
  "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "100",
  "elk.direction": "RIGHT",
  "elk.padding": `[left=${graphPadding},top=${graphPadding},right=${graphPadding},bottom=${graphPadding}]`,
};

export type NodePosition = {
  x: number;
  y: number;
};

export type LayoutDimensions = {
  place: { width: number; height: number };
  transition: { width: number; height: number };
  componentInstance?: { width: number; height: number };
};

/**
 * Calculates the optimal layout positions for nodes in an SDCPN graph using the ELK (Eclipse Layout Kernel) algorithm.
 *
 * This is a pure function that takes an SDCPN as input and returns the calculated positions.
 * It does not mutate any state or trigger side effects.
 *
 * ## Design note: layout-stable dimensions
 *
 * `dimensions` should be **stable across the user's visualization choice**
 * (compact vs. classic). Layout output must not depend on rendering mode —
 * otherwise toggling `compactNodes` would shift every node and visually
 * scramble the graph. Callers should normally pass {@link layoutNodeDimensions}
 * from `./dimensions`.
 *
 * @param sdcpn - The SDCPN to layout
 * @param dimensions - Node dimensions for places and transitions; should be
 *   layout-stable (independent of rendering mode), see note above.
 * @returns A promise that resolves to a map of node IDs to their calculated positions
 */
export const calculateGraphLayout = async (
  sdcpn: SDCPN,
  dimensions: LayoutDimensions,
): Promise<Record<string, NodePosition>> => {
  const componentInstances = sdcpn.componentInstances ?? [];

  if (
    sdcpn.places.length === 0 &&
    sdcpn.transitions.length === 0 &&
    componentInstances.length === 0
  ) {
    return {};
  }

  // Build ELK nodes from places and transitions
  const elkNodes: ElkNode["children"] = [
    ...sdcpn.places.map((place) => ({
      id: place.id,
      width: dimensions.place.width,
      height: dimensions.place.height,
    })),
    ...sdcpn.transitions.map((transition) => ({
      id: transition.id,
      width: dimensions.transition.width,
      height: dimensions.transition.height,
    })),
    ...componentInstances.map((instance) => ({
      id: instance.id,
      width: dimensions.componentInstance?.width ?? dimensions.transition.width,
      height:
        dimensions.componentInstance?.height ?? dimensions.transition.height,
    })),
  ];

  // Build ELK edges from input and output arcs
  const elkEdges: ElkNode["edges"] = [];
  for (const transition of sdcpn.transitions) {
    // Input arcs: place -> transition
    for (const inputArc of transition.inputArcs) {
      const endpoint = getArcEndpoint(inputArc);
      const sourceId = getArcEndpointNodeId(endpoint);
      elkEdges.push({
        id: `arc__${sourceId}-${transition.id}`,
        sources: [sourceId],
        targets: [transition.id],
      });
    }
    // Output arcs: transition -> place
    for (const outputArc of transition.outputArcs) {
      const endpoint = getArcEndpoint(outputArc);
      const targetId = getArcEndpointNodeId(endpoint);
      elkEdges.push({
        id: `arc__${transition.id}-${targetId}`,
        sources: [transition.id],
        targets: [targetId],
      });
    }
  }

  // Fusions join their members, so fused places and instances land near each
  // other: one edge from the first member's node to each of the others. Two
  // ports of one instance are one node, which gets no edge to itself. A
  // member whose place or instance is gone has no node: ELK refuses an edge
  // to one.
  const nodeIds = new Set(elkNodes.map(({ id }) => id));
  for (const [index, fusion] of (sdcpn.fusions ?? []).entries()) {
    const [first, ...rest] = new Set(
      fusion.members
        .map(getArcEndpointNodeId)
        .filter((nodeId) => nodeIds.has(nodeId)),
    );
    if (first === undefined) {
      continue;
    }
    for (const nodeId of rest) {
      elkEdges.push({
        // Numbered: two fusions can join the same two instances.
        id: `fusion__${index}-${first}-${nodeId}`,
        sources: [first],
        targets: [nodeId],
      });
    }
  }

  const graph: ElkNode = {
    id: "root",
    children: elkNodes,
    edges: elkEdges,
    layoutOptions: elkLayoutOptions,
  };

  const updatedElements = await getElk().layout(graph);

  const placeIds = new Set(sdcpn.places.map((place) => place.id));
  const componentInstanceIds = new Set(
    componentInstances.map((instance) => instance.id),
  );

  /**
   * ELK returns top-left positions, but the SDCPN store uses center
   * coordinates, so we offset by half the node dimensions.
   */
  // Keyed by place/transition/component-instance ids: no prototype.
  const positionsByNodeId: Record<string, NodePosition> =
    createUserKeyedRecord();
  for (const child of updatedElements.children ?? []) {
    if (child.x !== undefined && child.y !== undefined) {
      const nodeDimensions = placeIds.has(child.id)
        ? dimensions.place
        : componentInstanceIds.has(child.id)
          ? (dimensions.componentInstance ?? dimensions.transition)
          : dimensions.transition;

      positionsByNodeId[child.id] = {
        x: child.x + nodeDimensions.width / 2,
        y: child.y + nodeDimensions.height / 2,
      };
    }
  }

  return positionsByNodeId;
};
