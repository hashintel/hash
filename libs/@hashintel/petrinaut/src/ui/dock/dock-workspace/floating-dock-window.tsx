import { css, cx } from "@hashintel/ds-helpers/css";

import { FloatingResizeHandles } from "../../views/shared/floating-resize-handles";
import { useDock } from "../dock-context";
import { moveFloatingRect, resizeFloatingRect } from "../floating-rect";
import { DockGroupPanel } from "./dock-group";
import { panelSurfaceStyle } from "./dock-styles";
import { trackPointer } from "./track-pointer";

import type { FloatingWindow } from "../dock-layout";
import type { Size } from "@hashintel/petrinaut-core";

const frameStyle = css({
  position: "absolute",
  pointerEvents: "auto",
  display: "flex",
});

const surfaceStyle = css({
  flex: "[1]",
  "& > [data-dock-group]": { flex: "[1]", minHeight: "[0]" },
});

/** Presses that act on a control in the header rather than move the window. */
const headerControls = "button, input, select, textarea, a, [role='tab']";

const workspaceSizeOf = (element: HTMLElement): Size => ({
  width: element.parentElement?.clientWidth ?? Number.POSITIVE_INFINITY,
  height: element.parentElement?.clientHeight ?? Number.POSITIVE_INFINITY,
});

/**
 * A tab group floating over the workspace. Its header's empty space moves it,
 * its edges and corners resize it, and any press brings it to the front.
 */
export const FloatingDockWindow = ({
  floatingWindow,
  stackIndex,
}: {
  floatingWindow: FloatingWindow;
  /** Its place in the stack of windows, back to front. */
  stackIndex: number;
}) => {
  const { actions } = useDock();
  const { id, rect, group } = floatingWindow;
  const label = group.viewIds.join(", ");

  return (
    <div
      className={frameStyle}
      data-dock-window={id}
      data-dock-stack={stackIndex}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: stackIndex + 1,
      }}
      onPointerDownCapture={() => actions.raiseWindow(id)}
      onPointerDown={(event) => {
        const { target } = event;
        if (
          !(target instanceof Element) ||
          !target.closest("[data-dock-group-header]") ||
          target.closest(headerControls)
        ) {
          return;
        }
        const bounds = workspaceSizeOf(event.currentTarget);
        trackPointer(event, (delta) =>
          actions.moveWindow(id, moveFloatingRect(rect, delta, bounds)),
        );
      }}
    >
      <div
        className={cx(panelSurfaceStyle({ chrome: "window" }), surfaceStyle)}
      >
        <DockGroupPanel group={group} side={null} chrome="plain" />
      </div>
      <FloatingResizeHandles
        label={label}
        getHandleProps={(direction) => ({
          tabIndex: -1,
          onPointerDown: (event) => {
            event.stopPropagation();
            const frame = event.currentTarget.parentElement;
            if (!frame) {
              return;
            }
            const bounds = workspaceSizeOf(frame);
            trackPointer(event, (delta) =>
              actions.moveWindow(
                id,
                resizeFloatingRect(rect, direction, delta, bounds),
              ),
            );
          },
        })}
      />
    </div>
  );
};
