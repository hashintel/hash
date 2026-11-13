import { Handle, Position, type NodeProps } from "@xyflow/react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { fusionNameStyle } from "./fusion-name";
import { fusionStrokeColor } from "./fusion-style";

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

/** The name sits over the dot, clear of the links that meet in it. */
const nameAnchorStyle = css({
  position: "absolute",
  bottom: "[calc(100% + 6px)]",
  left: "[50%]",
  transform: "translateX(-50%)",
});

/**
 * Where the links of a fusion of more than two ports meet. The dot wears
 * the colour of the fusion's worst problem and, while the fusion is selected
 * or under the pointer, its name. A place or port dropped on it joins the
 * fusion.
 */
export const FusionJunctionNode: React.FC<
  NodeProps<FusionJunctionNodeType>
> = ({ data }) => {
  const lit = data.selected || data.focus !== "none";
  const color = fusionStrokeColor(data.severity);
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
      {data.named ? (
        <span className={cx(fusionNameStyle, nameAnchorStyle)}>
          {data.name}
        </span>
      ) : null}
    </div>
  );
};
