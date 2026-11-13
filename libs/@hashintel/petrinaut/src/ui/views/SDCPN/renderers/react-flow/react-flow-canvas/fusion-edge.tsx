import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  type EdgeProps,
  useInternalNode,
} from "@xyflow/react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { arcHaloColor } from "../../../styles/focus";
import { fusionLoopPath } from "./fusion-loop-path";
import { fusionNameStyle } from "./fusion-name";
import { fusionStrokeColor } from "./fusion-style";
import { EdgeUnderlay } from "./shared/edge-underlay";

import type { FusionEdgeType } from "./react-flow-types";

const strokeWidth = 2;
/** Long dashes with wide gaps: a join, not an arc that carries tokens. */
const dashPattern = "7 5";
const knotRadius = 5;

/** The name takes the knot's place, centred on it. */
const nameOnKnotStyle = css({
  position: "absolute",
  transform: "[translate(-50%, -50%) translate(var(--knot-x), var(--knot-y))]",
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
 * A fusion link: a dashed line between places that are one place, red or
 * amber with the fusion's problems. A fusion that holds a place of the net
 * meets there, and its links are bare. A fusion of two ports has no such
 * place: its link carries a knot at its middle, which gives way to the
 * fusion's name while the fusion is selected or under the pointer. A larger
 * fusion of ports runs its links to a junction, which carries both.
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
  const strokeColor = fusionStrokeColor(data?.severity);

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
      {data?.knot && !data.named ? (
        // Among the strokes, so that the knot fades with its line.
        <circle
          className="arc-strokes"
          cx={labelX}
          cy={labelY}
          r={knotRadius}
          fill="white"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      {data?.knot && data.named ? (
        <EdgeLabelRenderer>
          <span
            className={cx(fusionNameStyle, nameOnKnotStyle)}
            style={
              {
                "--knot-x": `${labelX}px`,
                "--knot-y": `${labelY}px`,
              } as React.CSSProperties
            }
          >
            {data.name}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
};
