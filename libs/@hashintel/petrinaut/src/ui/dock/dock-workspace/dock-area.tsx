import { Fragment } from "react";

import { css, cva } from "@hashintel/ds-helpers/css";

import { ResizeHandle } from "../../resize/resize-handle";
import { useDock } from "../dock-context";
import {
  availableViewIds,
  type DockGroup,
  type DockSide,
} from "../dock-layout";
import { DockGroupPanel } from "./dock-group";
import { trackPointer } from "./track-pointer";

import type { CSSProperties } from "react";

/** The smallest a group gets when the splitter beside it is dragged. */
const minGroupSize = 72;

const innerEdge = { left: "right", right: "left", bottom: "top" } as const;

const areaStyle = cva({
  base: {
    position: "absolute",
    display: "flex",
    boxSizing: "border-box",
    pointerEvents: "auto",
    transitionProperty: "[transform, left, right, bottom, opacity]",
    transitionDuration: "[220ms]",
    transitionTimingFunction: "[cubic-bezier(0.16, 1, 0.3, 1)]",
    "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
  },
  variants: {
    side: {
      left: { flexDirection: "column" },
      right: { flexDirection: "column" },
      bottom: { flexDirection: "row" },
    },
    flush: {
      true: {
        backgroundColor: "neutral.s00",
        borderColor: "neutral.s40",
        borderStyle: "solid",
        borderWidth: "[0]",
      },
      false: {},
    },
    shown: {
      true: {},
      false: { pointerEvents: "none" },
    },
  },
  compoundVariants: [
    { side: "left", flush: true, css: { borderRightWidth: "[1px]" } },
    { side: "right", flush: true, css: { borderLeftWidth: "[1px]" } },
    { side: "bottom", flush: true, css: { borderTopWidth: "[1px]" } },
    // A hidden dock slides out past the workspace edge, shadow and all.
    {
      side: "left",
      shown: false,
      css: { transform: "[translateX(calc(-100% - var(--dock-gap) - 24px))]" },
    },
    {
      side: "right",
      shown: false,
      css: { transform: "[translateX(calc(100% + var(--dock-gap) + 24px))]" },
    },
    {
      side: "bottom",
      shown: false,
      css: { transform: "[translateY(calc(100% + var(--dock-gap) + 24px))]" },
    },
  ],
});

const splitterStyle = cva({
  base: {
    position: "relative",
    flex: "[0 0 max(var(--dock-gap), 1px)]",
    touchAction: "none",
    // The visible strip may be a hairline; the grab area is wider.
    _before: {
      content: '""',
      position: "absolute",
      inset: "[-3px]",
    },
    _hover: { backgroundColor: "neutral.a30" },
    "&[data-resizing=true]": { backgroundColor: "blue.a40" },
  },
  variants: {
    axis: {
      column: { cursor: "ns-resize" },
      row: { cursor: "ew-resize" },
    },
    flush: {
      true: { backgroundColor: "neutral.s40" },
      false: { borderRadius: "full" },
    },
  },
});

const groupsStyle = css({
  display: "flex",
  flex: "[1]",
  minWidth: "[0]",
  minHeight: "[0]",
  "&[data-axis=column]": { flexDirection: "column" },
  "&[data-axis=row]": { flexDirection: "row" },
});

const GroupSplitter = ({
  side,
  before,
  after,
  flush,
}: {
  side: DockSide;
  before: DockGroup;
  after: DockGroup;
  flush: boolean;
}) => {
  const { actions } = useDock();
  const axis = side === "bottom" ? "row" : "column";

  return (
    <div
      role="separator"
      aria-orientation={axis === "row" ? "vertical" : "horizontal"}
      aria-label="Resize panels"
      className={splitterStyle({ axis, flush })}
      onPointerDown={(event) => {
        const previous = event.currentTarget.previousElementSibling;
        const next = event.currentTarget.nextElementSibling;
        if (!previous || !next) {
          return;
        }
        const lengthOf = (element: Element) => {
          const bounds = element.getBoundingClientRect();
          return axis === "row" ? bounds.width : bounds.height;
        };
        const firstLength = lengthOf(previous);
        const total = firstLength + lengthOf(next);
        const weightTotal = before.weight + after.weight;
        trackPointer(event, (delta) => {
          const first = Math.min(
            total - minGroupSize,
            Math.max(
              minGroupSize,
              firstLength + (axis === "row" ? delta.x : delta.y),
            ),
          );
          actions.setGroupWeights(side, {
            [before.id]: (weightTotal * first) / total,
            [after.id]: (weightTotal * (total - first)) / total,
          });
        });
      }}
    />
  );
};

/** Where a dock sits, given the docks it has to leave room for. */
const placementOf = (
  side: DockSide,
  size: number,
  insets: { left: number; bottom: number },
): CSSProperties => {
  const gap = "var(--dock-gap)";
  switch (side) {
    case "left":
      return { top: gap, left: gap, bottom: gap, width: size };
    case "right":
      return {
        top: gap,
        right: gap,
        bottom: `calc(${insets.bottom}px + ${gap})`,
        width: size,
      };
    case "bottom":
      return {
        left: `calc(${insets.left}px + ${gap})`,
        right: gap,
        bottom: gap,
        height: size,
      };
  }
};

/**
 * One dock along an edge of the workspace: its groups stacked along the edge
 * with splitters between them, and a handle on the inner edge that resizes
 * the dock. A hidden dock stays mounted and slides out of view.
 */
export const DockArea = ({ side }: { side: DockSide }) => {
  const { state, actions } = useDock();
  const dock = state.layout.docks[side];
  const shown = state.isDockShown(side);
  const flush = state.chrome.radius === 0;
  const availableGroups = dock.groups.filter(
    (group) => availableViewIds(group, state.isAvailable).length > 0,
  );
  // A dock whose views all went away, as Properties does on a deselect, keeps
  // its groups mounted as empty panels, so it slides out rather than vanish.
  const groups = availableGroups.length > 0 ? availableGroups : dock.groups;

  if (groups.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={`${side} panels`}
      aria-hidden={!shown}
      inert={!shown}
      data-dock-area={side}
      data-dock-shown={shown}
      className={areaStyle({ side, flush, shown })}
      style={placementOf(side, dock.size, state.insets)}
    >
      <ResizeHandle
        edge={innerEdge[side]}
        size={dock.size}
        onResize={(size) => actions.resizeDock(side, size)}
        minSize={state.sizeLimits[side].min}
        maxSize={state.sizeLimits[side].max}
        label={`Resize ${side} panels`}
      />
      <div
        className={groupsStyle}
        data-axis={side === "bottom" ? "row" : "column"}
      >
        {groups.map((group, index) => {
          const previous = groups[index - 1];
          return (
            <Fragment key={group.id}>
              {previous && (
                <GroupSplitter
                  side={side}
                  before={previous}
                  after={group}
                  flush={flush}
                />
              )}
              <DockGroupPanel
                group={group}
                side={side}
                chrome={flush ? "plain" : "card"}
                style={{ flex: `${group.weight} 1 0` }}
              />
            </Fragment>
          );
        })}
      </div>
    </section>
  );
};
