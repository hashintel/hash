import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from "@xyflow/react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { arcHaloColor } from "../../../styles/focus";
import { fusionPath, reversed } from "./fusion-path";
import { fusionNameStyle, fusionStrokeColor } from "./fusion-style";
import { EdgeUnderlay } from "./shared/edge-underlay";
import { sideNormals } from "./shared/outline-arcs";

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
 * A fusion link: a dashed line between places that are one place, red or
 * amber with the fusion's problems. A fusion that holds a place of the net
 * meets there, and its links are bare. A fusion of two ports has no such
 * place: its link carries a knot at its middle, which gives way to the
 * fusion's name while the fusion is selected or under the pointer. A larger
 * fusion of ports runs its links to a junction, which carries both. A link
 * leaves a pin level, on the side the pin is on, and crosses a junction on
 * the junction's heading, so the lines that meet there merge without a
 * corner.
 */
export const FusionEdge: React.FC<EdgeProps<FusionEdgeType>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}) => {
  const junction = data?.junction;
  const { path, middle } = fusionPath(
    {
      x: sourceX,
      y: sourceY,
      heading:
        junction?.end === "source"
          ? junction.heading
          : sideNormals[sourcePosition],
      card: data?.sourceCard ?? undefined,
    },
    {
      x: targetX,
      y: targetY,
      heading:
        junction?.end === "target"
          ? junction.heading
          : reversed(sideNormals[targetPosition]),
      card: data?.targetCard ?? undefined,
    },
  );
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
      {data?.knot ? (
        data.named ? (
          <EdgeLabelRenderer>
            <span
              className={cx(fusionNameStyle, nameOnKnotStyle)}
              style={
                {
                  "--knot-x": `${middle.x}px`,
                  "--knot-y": `${middle.y}px`,
                } as React.CSSProperties
              }
            >
              {data.name}
            </span>
          </EdgeLabelRenderer>
        ) : (
          // Among the strokes, so that the knot fades with its line.
          <circle
            className="arc-strokes"
            cx={middle.x}
            cy={middle.y}
            r={knotRadius}
            fill="white"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            style={{ pointerEvents: "none" }}
          />
        )
      ) : null}
    </>
  );
};
