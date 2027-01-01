import {
  BaseEdge,
  type EdgeProps,
  getBezierPath,
  useInternalNode,
} from "@xyflow/react";

import { useObjectView } from "../../../../../object-views/use-object-view";
import { problemStrokeColor } from "../../../../../shared/problem-severity";
import { arcHaloColor } from "../../../styles/focus";
import { ARC_STROKE_WIDTH } from "./arc-head";
import { fusionLoopPath } from "./fusion-loop-path";
import { LineUnderlay } from "./shared/line-underlay";

import type { FusionEdgeType } from "./react-flow-types";

/** Long dashes with wide gaps: a join, not an arc that carries tokens. */
const dashPattern = "7 5";
const fusionColor = "#7c3aed";
const knotRadius = 5;

/**
 * A fusion link: a dashed line between two places that are one place, with a
 * knot at its middle. The line and its knot turn red or amber with the
 * fusion's problems.
 */
export const FusionEdge: React.FC<EdgeProps<FusionEdgeType>> = ({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}) => {
  const card = useInternalNode(source);
  // Two pins of one card: a curve between them would run under the card.
  const [path, knotX, knotY] =
    card && source === target
      ? fusionLoopPath({
          sourceX,
          sourceY,
          targetX,
          targetY,
          cardTop: card.internals.positionAbsolute.y,
        })
      : getBezierPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
        });
  const view = useObjectView(
    data ? { type: "fusion", id: data.fusionId } : null,
  );
  const strokeColor = problemStrokeColor(data?.severity) ?? fusionColor;

  return (
    <g ref={view}>
      <LineUnderlay
        path={path}
        selected={selected}
        haloColor={arcHaloColor(data?.focus ?? "none")}
        strokeDasharray={dashPattern}
        strokeLinecap="round"
      />
      {/*
        A line the pane fades by its stroke, as it does an arc's. Its class
        is its own: the rules for an arc's line also end it short of a head.
      */}
      <BaseEdge
        id={id}
        className="fusion-line"
        path={path}
        style={{
          stroke: strokeColor,
          strokeWidth: ARC_STROKE_WIDTH,
          strokeDasharray: dashPattern,
          strokeLinecap: "round",
        }}
      />
      {/*
        A group the pane fades whole, so that the knot fades with its line:
        its ring lies on its white fill.
      */}
      <g
        className="arc-strokes"
        transform={`translate(${knotX}, ${knotY})`}
        style={{ pointerEvents: "none" }}
      >
        <circle
          r={knotRadius}
          fill="white"
          stroke={strokeColor}
          strokeWidth={ARC_STROKE_WIDTH}
        />
      </g>
    </g>
  );
};
