import { Handle, Position, type NodeProps } from "@xyflow/react";

import { css } from "@hashintel/ds-helpers/css";

import { problemStrokeColor } from "../../../../../constants/problem-severity";
import { fusionColor } from "./fusion-edge";

import type { FusionJunctionNodeType } from "./react-flow-types";

/** The side of the dot, which is also the size of its node. */
export const fusionJunctionSize = 14;

const dotStyle = css({
  position: "relative",
  width: "full",
  height: "full",
  boxSizing: "border-box",
  borderRadius: "full",
  border: "[2px solid var(--junction-color)]",
  backgroundColor: "[white]",
  cursor: "pointer",
  transition: "[box-shadow 120ms ease]",
  "&[data-lit]": {
    boxShadow:
      "[0 0 0 4px color-mix(in srgb, var(--junction-color) 22%, transparent)]",
  },
});

/** Both handles sit on the dot's centre, so every link ends at one point. */
const centreHandleStyle = css({
  top: "[50%]",
  left: "[50%]",
  width: "[1px]",
  height: "[1px]",
  minWidth: "[0]",
  minHeight: "[0]",
  border: "none",
  opacity: "[0]",
  transform: "translate(-50%, -50%)",
  pointerEvents: "none",
});

const nameStyle = css({
  position: "absolute",
  bottom: "[calc(100% + 6px)]",
  left: "[50%]",
  transform: "translateX(-50%)",
  paddingX: "[8px]",
  height: "[20px]",
  display: "flex",
  alignItems: "center",
  borderRadius: "full",
  border: "[1px solid #ddd6fe]",
  backgroundColor: "[white]",
  color: "[#4c1d95]",
  fontSize: "[11px]",
  fontWeight: "medium",
  whiteSpace: "nowrap",
  pointerEvents: "none",
});

/**
 * Where the links of a fusion of more than two meet. The dot wears the
 * colour of the fusion's worst problem and, while the fusion is selected or
 * in focus, its name. A place or port dropped on it joins the fusion.
 */
export const FusionJunctionNode: React.FC<
  NodeProps<FusionJunctionNodeType>
> = ({ data }) => {
  const lit = data.selected || data.focus !== "none";
  const color = problemStrokeColor(data.severity) ?? fusionColor;
  return (
    <div
      className={dotStyle}
      data-lit={lit ? "" : undefined}
      style={{ "--junction-color": color } as React.CSSProperties}
      title={data.name}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={centreHandleStyle}
        isConnectableStart={false}
      />
      <Handle
        type="source"
        position={Position.Right}
        className={centreHandleStyle}
        isConnectableStart={false}
      />
      {lit ? <span className={nameStyle}>{data.name}</span> : null}
    </div>
  );
};
