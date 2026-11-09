/**
 * @layerRoot ui.dock
 * @role Lays views out in docks and floating windows the user drags, splits, floats and resizes
 */

import { Portal } from "@ark-ui/react/portal";
import { useRef, type CSSProperties } from "react";

import { usePortalContainerRef } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useDock } from "./dock-context";
import { dockSides } from "./dock-layout";
import { canDockAt, floatingSizeOf } from "./dock-view";
import { DockArea } from "./dock-workspace/dock-area";
import { DockDragContext } from "./dock-workspace/dock-drag-context";
import { FloatingDockWindow } from "./dock-workspace/floating-dock-window";
import { useTabDrag, type TabDragSession } from "./dock-workspace/use-tab-drag";

const workspaceStyle = css({
  position: "absolute",
  inset: "0",
  pointerEvents: "none",
  zIndex: "[calc(var(--z-index-sticky) - 1)]",
  // Docks slide and resize without transitions while a resize is under way,
  // so the panel edge stays on the pointer.
  "&:has([data-resizing=true]) [data-dock-area], &[data-animated=false] [data-dock-area]":
    { transition: "[none]" },
});

/**
 * The corners of the bar above the workspace, curving down into the gap.
 * Their radius is the panels' radius plus the gap, so the curve runs
 * concentric with the corners of the panels docked beneath it.
 */
const concaveCornerStyle = css({
  position: "absolute",
  top: "0",
  width: "[var(--dock-fillet)]",
  height: "[var(--dock-fillet)]",
  pointerEvents: "none",
  "&[data-corner=left]": {
    left: "0",
    background:
      "[radial-gradient(circle at 100% 100%, transparent calc(var(--dock-fillet) - 1px), {colors.neutral.s40} calc(var(--dock-fillet) - 0.5px), {colors.neutral.s40} var(--dock-fillet), {colors.neutral.s00} calc(var(--dock-fillet) + 0.5px))]",
  },
  "&[data-corner=right]": {
    right: "0",
    background:
      "[radial-gradient(circle at 0% 100%, transparent calc(var(--dock-fillet) - 1px), {colors.neutral.s40} calc(var(--dock-fillet) - 0.5px), {colors.neutral.s40} var(--dock-fillet), {colors.neutral.s00} calc(var(--dock-fillet) + 0.5px))]",
  },
});

const previewStyle = css({
  position: "fixed",
  zIndex: "[100000]",
  pointerEvents: "none",
  borderRadius: "[max(var(--dock-radius, 0px), 6px)]",
  backgroundColor: "blue.a20",
  outline: "[1.5px solid {colors.blue.a70}]",
  outlineOffset: "[-1.5px]",
  transitionProperty: "[left, top, width, height]",
  transitionDuration: "[90ms]",
  transitionTimingFunction: "[ease-out]",
});

const ghostStyle = css({
  position: "fixed",
  zIndex: "[100001]",
  pointerEvents: "none",
  paddingX: "[10px]",
  paddingY: "[4px]",
  borderRadius: "[6px]",
  backgroundColor: "neutral.s00",
  color: "neutral.s120",
  fontSize: "xs",
  fontWeight: "medium",
  whiteSpace: "nowrap",
  boxShadow:
    "[0 0 0 1px rgba(15, 23, 42, 0.12), 0 6px 16px -4px rgba(15, 23, 42, 0.25)]",
});

/**
 * The drop preview and the dragged tab's label. Portaled into the editor's
 * own container rather than the document body, where the design tokens and
 * the editor's font do not reach.
 */
const DragFeedback = ({ session }: { session: TabDragSession }) => {
  const container = usePortalContainerRef();
  return (
    <Portal container={container}>
      {session.preview && (
        <div
          className={previewStyle}
          style={{
            left: session.preview.x,
            top: session.preview.y,
            width: session.preview.width,
            height: session.preview.height,
          }}
        />
      )}
      <div
        className={ghostStyle}
        style={{ left: session.pointer.x + 12, top: session.pointer.y + 10 }}
      >
        {session.title}
      </div>
    </Portal>
  );
};

/**
 * Draws the docks and floating windows of the surrounding `DockProvider` over
 * whatever the workspace holds, and runs the tab drags that rearrange them.
 * It covers its positioned parent and lets pointer events through to it
 * everywhere a panel is not.
 */
export const DockWorkspace = ({ animated }: { animated: boolean }) => {
  const { state, actions } = useDock();
  const rootRef = useRef<HTMLDivElement>(null);
  const { gap, radius } = state.chrome;

  const { session, begin } = useTabDrag({
    getRoot: () => rootRef.current,
    canDockAt: (viewId, side) => {
      const view = state.viewById(viewId);
      return view !== undefined && canDockAt(view, side);
    },
    floatingSizeOf: (viewId) => {
      const view = state.viewById(viewId);
      return view ? floatingSizeOf(view) : { width: 360, height: 320 };
    },
    dockSize: (side) => state.layout.docks[side].size,
    onDrop: actions.moveView,
  });

  const chromeVariables: CSSProperties & Record<`--${string}`, string> = {
    "--dock-gap": `${gap}px`,
    "--dock-radius": `${radius}px`,
    "--dock-fillet": `${radius + gap}px`,
  };

  // Windows render in a stable order and stack by z-index, so raising one
  // never moves its element while a press on it is under way.
  const windows = state.layout.floating
    .map((floatingWindow, stackIndex) => ({ floatingWindow, stackIndex }))
    .toSorted((first, second) =>
      first.floatingWindow.id.localeCompare(second.floatingWindow.id),
    );

  return (
    <DockDragContext
      value={{ beginTabDrag: begin, draggingViewId: session?.viewId ?? null }}
    >
      <div
        ref={rootRef}
        className={workspaceStyle}
        data-animated={animated}
        style={chromeVariables}
      >
        {gap > 0 && (
          <>
            <div className={concaveCornerStyle} data-corner="left" />
            <div className={concaveCornerStyle} data-corner="right" />
          </>
        )}
        {dockSides.map((side) => (
          <DockArea key={side} side={side} />
        ))}
        {windows.map(({ floatingWindow, stackIndex }) => (
          <FloatingDockWindow
            key={floatingWindow.id}
            floatingWindow={floatingWindow}
            stackIndex={stackIndex}
          />
        ))}
      </div>
      {session && <DragFeedback session={session} />}
    </DockDragContext>
  );
};
