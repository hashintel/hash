import {
  BaseEdge,
  getBezierPath,
  Position,
  type EdgeProps,
  useInternalNode,
} from "@xyflow/react";

import { css } from "@hashintel/ds-helpers/css";

import { problemStrokeColor } from "../../../../../constants/problem-severity";
import { arcHaloColor } from "../../../styles/focus";
import { fusionLoopPath } from "./fusion-loop-path";
import { EdgeUnderlay } from "./shared/edge-underlay";

import type { FusionEdgeType } from "./react-flow-types";

const strokeWidth = 2;
/** Long dashes with wide gaps: a join, not an arc that carries tokens. */
const dashPattern = "7 5";
export const fusionColor = "#7c3aed";
const knotRadius = 5;

const labelStyle = css({
  fontSize: "[11px]",
  fontWeight: "medium",
  fill: "[#4c1d95]",
  pointerEvents: "none",
});

const labelBackgroundStyle = css({
  fill: "[white]",
  stroke: "[#ddd6fe]",
  strokeWidth: "[1px]",
});

/**
 * The path of a link to a junction: out of the member's pin on the side it
 * sits on, then straight into the dot, from whichever way that is.
 */
const spokePath = (
  member: { x: number; y: number; position: Position },
  junction: { x: number; y: number },
): string => {
  const length = Math.hypot(junction.x - member.x, junction.y - member.y);
  const reach = Math.min(80, Math.max(24, length * 0.45));
  const outward = member.position === Position.Left ? -reach : reach;
  return `M ${member.x},${member.y} C ${member.x + outward},${member.y} ${junction.x},${junction.y} ${junction.x},${junction.y}`;
};

/**
 * A fusion link: a dashed line between places that are one place. The link
 * of a fusion of two carries a knot at its middle, which gives way to the
 * fusion's name while the fusion is selected or in focus. A link of a larger
 * fusion runs to its junction, which carries both. The line turns red or
 * amber with the fusion's problems.
 */
export const FusionEdge: React.FC<EdgeProps<FusionEdgeType>> = ({
  id,
  source: sourceNodeId,
  target: targetNodeId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}) => {
  const card = useInternalNode(sourceNodeId);
  const source = { x: sourceX, y: sourceY, position: sourcePosition };
  const target = { x: targetX, y: targetY, position: targetPosition };
  const junctionEnd = data?.junctionEnd ?? null;
  // Two pins of one card: a curve between them would run under the card.
  const direct =
    card && sourceNodeId === targetNodeId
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
  const [path, labelX, labelY] =
    junctionEnd === null
      ? direct
      : [
          junctionEnd === "target"
            ? spokePath(source, target)
            : spokePath(target, source),
          0,
          0,
        ];
  const strokeColor = problemStrokeColor(data?.severity) ?? fusionColor;
  const showName =
    data?.name !== undefined && (selected === true || data.focus !== "none");
  const labelWidth = (data?.name.length ?? 0) * 6.5 + 12;

  return (
    <>
      <g className="arc-strokes">
        <EdgeUnderlay
          id={id}
          path={path}
          selected={selected}
          haloColor={arcHaloColor(data?.focus ?? "none")}
          strokeWidth={strokeWidth}
          strokeDasharray={dashPattern}
          strokeLinecap="round"
        />
        <BaseEdge
          id={id}
          path={path}
          style={{
            stroke: strokeColor,
            strokeWidth,
            strokeDasharray: dashPattern,
            strokeLinecap: "round",
          }}
        />
      </g>
      {junctionEnd === null ? (
        // Among the strokes, so that the knot fades with its line.
        <g
          className="arc-strokes"
          transform={`translate(${labelX}, ${labelY})`}
          style={{ pointerEvents: "none" }}
        >
          {showName ? (
            <>
              <rect
                className={labelBackgroundStyle}
                x={-labelWidth / 2}
                y={-10}
                width={labelWidth}
                height={20}
                rx={10}
              />
              <text
                className={labelStyle}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {data.name}
              </text>
            </>
          ) : (
            <circle
              r={knotRadius}
              fill="white"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
          )}
        </g>
      ) : null}
    </>
  );
};
