import { Portal } from "@ark-ui/react/portal";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  PortalContainerContext,
  usePortalContainerRef,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

/** How long the panel takes to open or close, as the styles below spell it. */
const DURATION_MS = 260;
const VIEWPORT_GAP = 8;

// A portal container is often a full-bleed layer that lets presses through,
// so the panel takes its own presses back.
const panelStyle = css({
  position: "fixed",
  zIndex: "popover",
  overflow: "hidden",
  pointerEvents: "auto",
  // The anchor's own outline and fill, so the panel starts as the anchor.
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  boxShadow: "[0 0 0 0 transparent]",
  transitionProperty: "[width, height, box-shadow]",
  transitionDuration: "[260ms]",
  transitionTimingFunction: "[cubic-bezier(0.3, 0, 0.1, 1)]",
  "&[data-expanded]": {
    boxShadow: "[0 8px 24px -6px rgba(0, 0, 0, 0.18)]",
  },
  "@media (prefers-reduced-motion: reduce)": {
    transitionDuration: "[0ms]",
  },
});

// Laid out at its full size from the start and pinned to the corner the
// panel grows from, so the growing panel uncovers it and nothing reflows.
const layoutStyle = css({
  position: "absolute",
  display: "flex",
  "&[data-opens=up]": { flexDirection: "column", bottom: "0" },
  "&[data-opens=down]": { flexDirection: "column-reverse", top: "0" },
});

const bodyStyle = css({
  flex: "[1]",
  minHeight: "0",
  overflowY: "auto",
  opacity: "0",
  transition: "[opacity 260ms ease]",
  "[data-expanded] &": { opacity: "1" },
  "@media (prefers-reduced-motion: reduce)": {
    transitionDuration: "[0ms]",
  },
});

const anchorRowStyle = css({ flexShrink: 0 });

type Origin = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
};

const measure = (anchor: Element): Origin => {
  const rect = anchor.getBoundingClientRect();
  return {
    top: rect.top,
    bottom: rect.bottom,
    left: rect.left,
    right: rect.right,
    width: rect.width,
    height: rect.height,
    viewportWidth: document.documentElement.clientWidth,
    viewportHeight: document.documentElement.clientHeight,
  };
};

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A panel that opens out of the element it is anchored to. It is rendered in
 * a portal over the anchor, at the anchor's place and size, and grows from
 * there to the size of its content: towards whichever of up and down has
 * more room, and away from the nearer side of the viewport.
 *
 * `anchorRow` is drawn where the anchor is and stays there while the body
 * appears beside it, so the anchor reads as the panel's own first row. A
 * press on it, Escape, or a press outside the panel plays the panel back
 * into the anchor before `onClose` is called.
 */
export const ExpandingPanel = ({
  anchorRef,
  label,
  minWidth,
  anchorRow,
  initialFocusRef,
  onClose,
  children,
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  /** The panel's accessible name. */
  label: string;
  /** The least width of the open panel; the anchor's width if that is more. */
  minWidth: number;
  anchorRow: React.ReactNode;
  /** What to focus once the panel is open. The panel itself if omitted. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: React.ReactNode;
}) => {
  const portalContainerRef = usePortalContainerRef();
  const panelRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [layoutHeight, setLayoutHeight] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const closingRef = useRef(false);

  useLayoutEffect(() => {
    const update = () => {
      if (anchorRef.current) {
        setOrigin(measure(anchorRef.current));
      }
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [anchorRef]);

  const isPlaced = origin !== null;
  useLayoutEffect(() => {
    const layout = layoutRef.current;
    if (!isPlaced || !layout) {
      return undefined;
    }
    setLayoutHeight(layout.offsetHeight);
    if (typeof ResizeObserver !== "function") {
      return undefined;
    }
    const observer = new ResizeObserver(() =>
      setLayoutHeight(layout.offsetHeight),
    );
    observer.observe(layout);
    return () => observer.disconnect();
  }, [isPlaced]);

  useEffect(() => {
    if (!isPlaced) {
      return undefined;
    }
    // The panel is painted once at the anchor's size, then grows.
    const frame = requestAnimationFrame(() => {
      setExpanded(true);
      (initialFocusRef?.current ?? panelRef.current)?.focus({
        preventScroll: true,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [isPlaced, initialFocusRef]);

  const close = () => {
    if (closingRef.current) {
      return;
    }
    closingRef.current = true;
    setExpanded(false);
    anchorRef.current?.focus({ preventScroll: true });
    window.setTimeout(onClose, prefersReducedMotion() ? 0 : DURATION_MS);
  };
  const closeRef = useRef(close);
  useLayoutEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panelRef.current?.contains(event.target)
      ) {
        closeRef.current();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!isPlaced || !panel) {
      return undefined;
    }
    // Escape closes the panel and goes no further, so that it does not also
    // reach the editor's own shortcuts. A layer open inside the panel takes
    // the key first.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        closeRef.current();
      }
    };
    panel.addEventListener("keydown", onKeyDown);
    return () => panel.removeEventListener("keydown", onKeyDown);
  }, [isPlaced]);

  if (!origin) {
    return null;
  }

  const opensUp = origin.top > origin.viewportHeight - origin.bottom;
  const growsLeft = origin.left + origin.width / 2 > origin.viewportWidth / 2;
  const openWidth = Math.min(
    Math.max(origin.width, minWidth),
    origin.viewportWidth - 2 * VIEWPORT_GAP,
  );
  const maxHeight =
    (opensUp ? origin.bottom : origin.viewportHeight - origin.top) -
    VIEWPORT_GAP;
  const openHeight = Math.min(layoutHeight ?? origin.height, maxHeight);

  return (
    <Portal container={portalContainerRef}>
      <div
        ref={panelRef}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className={panelStyle}
        data-expanded={expanded ? "" : undefined}
        style={{
          ...(growsLeft
            ? { right: origin.viewportWidth - origin.right }
            : { left: origin.left }),
          ...(opensUp
            ? { bottom: origin.viewportHeight - origin.bottom }
            : { top: origin.top }),
          width: expanded ? openWidth : origin.width,
          height: expanded ? openHeight : origin.height,
        }}
      >
        {/* A layer opened from inside the panel portals into the panel, so a
            press on it is not a press outside. */}
        <PortalContainerContext value={panelRef}>
          <div
            ref={layoutRef}
            className={layoutStyle}
            data-opens={opensUp ? "up" : "down"}
            style={{
              width: openWidth,
              maxHeight,
              ...(growsLeft ? { right: 0 } : { left: 0 }),
            }}
          >
            <div className={bodyStyle}>{children}</div>
            {/* A press on the row closes the panel, as it opened it. */}
            <div
              role="presentation"
              className={anchorRowStyle}
              style={{ height: origin.height }}
              onClick={close}
            >
              {anchorRow}
            </div>
          </div>
        </PortalContainerContext>
      </div>
    </Portal>
  );
};
