import { ARC_STROKE_WIDTH, arcHeadPath } from "./arc-head";
import {
  curvePath,
  fixedEndpoint,
  getArcPreviewLine,
  getOutlineNode,
} from "./shared/outline-arcs";

import type { NodeType } from "./react-flow-types";
import type { ConnectionLineComponent } from "@xyflow/react";

const previewColor = "var(--colors-blue-s80)";

/**
 * The arc being drawn: from the source node's outline, or the port it was
 * dragged from, to the pointer, and to the target's outline or port once the
 * target is valid. Its head is the head the arc will have. Its ends aim at
 * the centres of its nodes, and the arc takes its point among the arcs of
 * each node once it is created.
 */
export const OutlineConnectionLine: ConnectionLineComponent<NodeType> = ({
  fromNode,
  fromX,
  fromY,
  fromPosition,
  toNode,
  toX,
  toY,
  toPosition,
  connectionStatus,
  connectionLineStyle,
}) => {
  const sourceOutline = getOutlineNode(fromNode.data);
  const snapped = connectionStatus === "valid" && toNode !== null;
  const targetOutline = snapped ? getOutlineNode(toNode.data) : null;
  const { curve, tip, arrival } = getArcPreviewLine(
    sourceOutline ?? fixedEndpoint(fromX, fromY, fromPosition),
    targetOutline ?? fixedEndpoint(toX, toY, snapped ? toPosition : undefined),
  );
  return (
    <>
      <path
        className="react-flow__connection-path"
        d={curvePath(curve)}
        fill="none"
        strokeDasharray={connectionStatus === "valid" ? undefined : "5 4"}
        style={{
          stroke: previewColor,
          strokeWidth: ARC_STROKE_WIDTH,
          ...connectionLineStyle,
        }}
      />
      <path d={arcHeadPath(tip, arrival)} fill={previewColor} />
    </>
  );
};
