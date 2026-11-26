import { MiniMap as ReactFlowMiniMap, useStore } from "@xyflow/react";

import { css, cx } from "@hashintel/ds-helpers/css";

import { bindStyle } from "../../../../../shared/readings";
import { useCanvasInsetsReader } from "../../../../../shared/use-canvas-insets";
import { focusRoleClass, miniMapFocusColor } from "../../../styles/focus";
import { miniMapPlaceFillColor } from "../../../styles/type-colors";

import type { NodeType } from "./react-flow-types";
import type { MiniMapNodeProps } from "@xyflow/react";

const miniMapClassName = css({
  backgroundColor: "white.a95",
  borderRadius: "md",
  backdropFilter: "[blur(20px)]",
  "& svg": {
    borderRadius: "md",
  },
});

const DEFAULT_TRANSITION_FILL = "#6b7280";
const DEFAULT_COMPONENT_FILL = "#0f766e";
/** Thick and solid: at map scale a ring has to carry the whole signal. */
const FOCUS_STROKE_WIDTH = 22;

/**
 * Custom node renderer for the MiniMap.
 * Renders place nodes as circles and transition nodes as rectangles, carrying
 * the canvas's focus roles: a shape at the focused item is boxed in the
 * role's colour and the rest of the net drops far back, so a glance at the
 * map answers "where is this neighbourhood" on a net larger than the screen.
 * The map is too small for the canvas's white band, so the box and the fade
 * carry it alone.
 */
const MiniMapNode: React.FC<MiniMapNodeProps> = ({
  id,
  x,
  y,
  width,
  height,
}) => {
  // MiniMapNodeProps doesn't include node data, so we look it up from the store
  const node = useStore(
    (state) => state.nodeLookup.get(id) as NodeType | undefined,
  );

  if (!node) {
    return null;
  }

  // The frame of an open group is an outline around the shapes it holds.
  if (node.data.kind === "group" && !node.data.collapsed) {
    return (
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={14}
        className="minimap-shape"
        style={{
          fill: "none",
          stroke: DEFAULT_TRANSITION_FILL,
          strokeWidth: FOCUS_STROKE_WIDTH / 2,
        }}
      />
    );
  }

  // Compute colors based on node type and type color
  const fill =
    node.data.kind === "place"
      ? miniMapPlaceFillColor(node.data.typeColor)
      : node.data.kind === "componentInstance"
        ? DEFAULT_COMPONENT_FILL
        : DEFAULT_TRANSITION_FILL;

  const focus = node.selected ? "focused" : node.data.focus;
  const ringColor = miniMapFocusColor(focus);
  // The pane fades the shapes outside the neighbourhood, keyed off these
  // classes, so a hover leaves every other shape's props untouched.
  const shapeClass = cx("minimap-shape", ringColor && focusRoleClass);
  const shapeStyle = {
    fill,
    stroke: ringColor ?? "none",
    strokeWidth: ringColor === undefined ? 0 : FOCUS_STROKE_WIDTH,
    // Solid, and painted outside the shape rather than straddling its edge,
    // so the box reads as a box and the fill stays the token type's colour.
    strokeOpacity: 1,
    paintOrder: "stroke",
  };

  if (node.data.kind === "place") {
    return (
      <circle
        cx={x + width / 2}
        cy={y + height / 2}
        r={Math.min(width, height) / 2}
        className={shapeClass}
        style={shapeStyle}
      />
    );
  }

  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={
        node.data.kind === "componentInstance" || node.data.kind === "group"
          ? 12
          : undefined
      }
      className={shapeClass}
      style={shapeStyle}
    />
  );
};

/**
 * A wrapper around ReactFlow's MiniMap with custom styling.
 * Renders place nodes as circles and transition nodes as rectangles.
 * Positions at the top right, clear of panels over the canvas.
 */
export const MiniMap = () => {
  const readInsets = useCanvasInsetsReader();
  // True inset from the canvas edges (react-flow's default 15px panel margin
  // is zeroed below) — matches the viewport controls' offset.
  const minimapOffset = 12;

  return (
    // React Flow's minimap takes no ref, so this box, which lays nothing out,
    // finds it. The offset is written on the minimap's own element: as a
    // custom property on this box it would restyle every shape in the map on
    // each frame of a panel's slide.
    <div
      style={{ display: "contents" }}
      ref={(box) => {
        const miniMap = box?.firstElementChild;
        return miniMap instanceof HTMLElement
          ? bindStyle(miniMap, {
              right: () => minimapOffset + readInsets().right,
            })
          : undefined;
      }}
    >
      <ReactFlowMiniMap
        pannable
        zoomable
        ariaLabel=""
        className={miniMapClassName}
        style={{
          margin: 0,
          top: minimapOffset,
          bottom: "auto",
          left: "auto",
          width: 116,
          height: 65,
        }}
        maskColor="rgba(0, 0, 0, 0.15)"
        maskStrokeWidth={0}
        nodeComponent={MiniMapNode}
        offsetScale={2}
      />
    </div>
  );
};
