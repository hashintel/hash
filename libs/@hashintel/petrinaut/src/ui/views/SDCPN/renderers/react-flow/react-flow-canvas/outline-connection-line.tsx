import { ARC_STROKE_WIDTH, arcHeadPath } from "./arc-head";
import { useArcLayerInput } from "./arc-layer-context";
import { joinedPairs } from "./shared/joined-pairs";
import {
  curvePath,
  fixedEndpoint,
  getOutlineArcLine,
  getOutlineNode,
} from "./shared/outline-arcs";

import type { NodeType } from "./react-flow-types";
import type { ConnectionLineComponent } from "@xyflow/react";

const previewColor = "var(--colors-blue-s80)";

/**
 * The arc being drawn, along the path it will take once created: from the
 * source node's outline, or the port it was dragged from, to the pointer, and
 * to the target's outline or port once the target is valid. Its head is the
 * head the arc will have.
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
  // The lane of an arc that has a line running the other way: an arc or a
  // fusion link. React Flow mounts this only while a connection is drawn.
  const { scene } = useArcLayerInput();
  const hasReverseArc =
    toNode !== null &&
    joinedPairs([...scene.arcs, ...scene.fusions])(toNode.id, fromNode.id);
  const sourceOutline = getOutlineNode(fromNode.data);
  const snapped = connectionStatus === "valid" && toNode !== null;
  const targetOutline = snapped ? getOutlineNode(toNode.data) : null;
  const { curve, tip, arrival } = getOutlineArcLine(
    sourceOutline ?? fixedEndpoint(fromX, fromY, fromPosition),
    targetOutline ?? fixedEndpoint(toX, toY, snapped ? toPosition : undefined),
    snapped && hasReverseArc,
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
