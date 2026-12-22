import { alpha, Box } from "@mui/material";
import { useRef } from "react";

import {
  collapsedSidebarWidth,
  sidebarMaxWidth,
  sidebarMinWidth,
  useSidebarContext,
} from "./sidebar-context";

import type { PointerEvent } from "react";

const step = 10;

const trackPointerHeight = (event: PointerEvent<HTMLDivElement>) => {
  event.currentTarget.style.setProperty(
    "--pointer-y",
    `${event.nativeEvent.offsetY}px`,
  );
};

export const SidebarResizeHandle = () => {
  const {
    sidebarOpen,
    sidebarWidth,
    openSidebar,
    closeSidebar,
    resizing,
    previewWidth,
    resizeSidebar,
  } = useSidebarContext();
  const width = sidebarOpen ? sidebarWidth : collapsedSidebarWidth;
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);

  const cancelDrag = () => {
    drag.current = null;
    previewWidth(undefined);
  };

  return (
    <Box
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={collapsedSidebarWidth}
      aria-valuemax={sidebarMaxWidth}
      aria-valuenow={width}
      aria-valuetext={sidebarOpen ? `${width} pixels` : "Collapsed"}
      tabIndex={0}
      style={{ left: width }}
      sx={({ palette, zIndex }) => ({
        position: "absolute",
        top: 0,
        bottom: 0,
        width: 8,
        transform: "translateX(-50%)",
        zIndex: zIndex.drawer,
        cursor: "col-resize",
        touchAction: "none",
        userSelect: "none",
        outline: "none",
        // Keep the end under the pointer solid. The opposite end stays feathered.
        "--fade": "min(12%, 72px)",
        "--top-fade":
          "clamp(0px, var(--pointer-y, 50%) - var(--fade), var(--fade))",
        "--bottom-fade":
          "clamp(0px, 100% - var(--pointer-y, 50%) - var(--fade), var(--fade))",
        maskImage:
          "linear-gradient(transparent, black var(--top-fade), black calc(100% - var(--bottom-fade)), transparent)",
        "&::after": {
          content: '""',
          position: "absolute",
          inset: "0 3px",
          backgroundColor: palette.grey[resizing ? 700 : 600],
          boxShadow: `0 0 6px 1px ${alpha(palette.grey[600], 0.24)}`,
          opacity: resizing ? 1 : 0,
          transform: resizing ? "scaleX(0.75)" : "scaleX(0.5)",
          "@media (prefers-reduced-motion: no-preference)": {
            transition: "opacity 150ms ease-out, transform 150ms ease-out",
          },
        },
        "&:hover::after, &:focus-visible::after": {
          opacity: 1,
          transform: "scaleX(0.75)",
        },
      })}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) {
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          offset: event.clientX - width,
        };
      }}
      onPointerEnter={trackPointerHeight}
      onPointerLeave={(event) => {
        event.currentTarget.style.removeProperty("--pointer-y");
      }}
      onPointerMove={(event) => {
        trackPointerHeight(event);
        if (drag.current?.pointerId === event.pointerId) {
          previewWidth(Math.round(event.clientX - drag.current.offset));
        }
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId === event.pointerId) {
          resizeSidebar(Math.round(event.clientX - drag.current.offset));
          drag.current = null;
        }
      }}
      onLostPointerCapture={cancelDrag}
      onPointerCancel={cancelDrag}
      onDoubleClick={() => resizeSidebar(sidebarMaxWidth)}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowLeft":
            resizeSidebar(width - step);
            break;
          case "ArrowRight":
            resizeSidebar(sidebarOpen ? width + step : sidebarMinWidth);
            break;
          case "Home":
            closeSidebar();
            break;
          case "End":
            resizeSidebar(sidebarMaxWidth);
            break;
          case "Enter":
            if (sidebarOpen) {
              closeSidebar();
            } else {
              openSidebar();
            }
            break;
          case "Escape":
            cancelDrag();
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
};
