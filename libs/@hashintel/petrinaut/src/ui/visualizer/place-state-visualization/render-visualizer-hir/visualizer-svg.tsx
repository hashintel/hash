/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions -- The SVG switches from an image to a keyboard-accessible application while exploring. */
import { useEffect, useRef, useState } from "react";

import { useUserSettings } from "../../../../react/state/user-settings-context";
import { ViewportControls } from "./viewport-controls";
import { viewportStyle } from "./viewport-style";
import {
  cameraViewBox,
  panCamera,
  pointerFrame,
  zoomCamera,
} from "./visualizer-svg/camera";
import { useSceneCamera } from "./visualizer-svg/use-scene-camera";

import type { Point, Size } from "./visualizer-svg/camera";
import type { VisualizerSvgOptions } from "@hashintel/petrinaut-core";
import type { PointerEvent, ReactNode, SVGProps } from "react";

const localPoint = (
  element: SVGSVGElement,
  point: { clientX: number; clientY: number },
  size: Size,
): Point => {
  const bounds = element.getBoundingClientRect();
  return {
    x: ((point.clientX - bounds.left) * size.width) / bounds.width,
    y: ((point.clientY - bounds.top) * size.height) / bounds.height,
  };
};

export const VisualizerSvg = ({
  options,
  size,
  children,
  legacyProps,
}: {
  options: VisualizerSvgOptions;
  size: Size;
  children?: ReactNode;
  legacyProps?: SVGProps<SVGSVGElement>;
}) => {
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
  const { camera, homeZoom, changed, navigate, reset } = useSceneCamera(
    options,
    size,
    showAnimations,
  );
  const [exploring, setExploring] = useState(false);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const panRef = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const navigable = options.navigation === "pan-zoom";

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !exploring) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const delta =
        event.deltaY *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
      const anchor = localPoint(svg, event, size);
      navigate((previous) =>
        zoomCamera(
          previous,
          Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.005),
          anchor,
          size,
          homeZoom,
        ),
      );
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [exploring, size, homeZoom, navigate]);

  const endPointer = (event: PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    event.stopPropagation();
    setDragging(pointers.current.size > 0);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      className={viewportStyle}
      data-visualizer-scene
      data-animated={showAnimations}
      role="group"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !exploring) return;
        event.preventDefault();
        event.stopPropagation();
        setExploring(false);
        panRef.current?.focus({ preventScroll: true });
      }}
    >
      <svg
        {...legacyProps}
        ref={svgRef}
        width="100%"
        height="100%"
        viewBox={cameraViewBox(camera, size)}
        preserveAspectRatio="xMidYMid meet"
        style={{
          ...legacyProps?.style,
          display: "block",
          backgroundColor:
            options.backgroundColor ?? legacyProps?.style?.backgroundColor,
          cursor: exploring ? (dragging ? "grabbing" : "grab") : undefined,
          touchAction: exploring ? "none" : undefined,
        }}
        role={exploring ? "application" : undefined}
        tabIndex={exploring ? 0 : -1}
        aria-label={exploring ? "Pan and zoom SVG scene" : undefined}
        onPointerDown={(event) => {
          if (!exploring || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(
            event.pointerId,
            localPoint(event.currentTarget, event, size),
          );
          setDragging(true);
        }}
        onPointerMove={(event) => {
          if (!exploring || !pointers.current.has(event.pointerId)) return;
          event.stopPropagation();
          const previous = pointerFrame(pointers.current)!;
          pointers.current.set(
            event.pointerId,
            localPoint(event.currentTarget, event, size),
          );
          const next = pointerFrame(pointers.current)!;
          navigate((current) => {
            const panned = panCamera(current, {
              x: next.center.x - previous.center.x,
              y: next.center.y - previous.center.y,
            });
            return previous.distance > 0 && next.distance > 0
              ? zoomCamera(
                  panned,
                  next.distance / previous.distance,
                  next.center,
                  size,
                  homeZoom,
                )
              : panned;
          });
        }}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onLostPointerCapture={endPointer}
        onKeyDown={(event) => {
          if (!exploring) return;
          const delta = event.shiftKey ? 80 : 20;
          const movement: Record<string, Point> = {
            ArrowLeft: { x: delta, y: 0 },
            ArrowRight: { x: -delta, y: 0 },
            ArrowUp: { x: 0, y: delta },
            ArrowDown: { x: 0, y: -delta },
          };
          const direction = movement[event.key];
          if (direction) navigate((previous) => panCamera(previous, direction));
          else if (["+", "=", "-"].includes(event.key))
            navigate((previous) =>
              zoomCamera(
                previous,
                event.key === "-" ? 1 / 1.2 : 1.2,
                { x: size.width / 2, y: size.height / 2 },
                size,
                homeZoom,
              ),
            );
          else if (event.key === "0") reset();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {children}
      </svg>
      {navigable ? (
        <ViewportControls
          exploreRef={panRef}
          exploreLabel="Pan and zoom"
          exploreIcon="hand"
          exploring={exploring}
          onExploreToggle={() => {
            setExploring(!exploring);
            if (!exploring) svgRef.current?.focus({ preventScroll: true });
          }}
          changed={changed}
          onReset={() => {
            reset();
            (exploring ? svgRef.current : panRef.current)?.focus({
              preventScroll: true,
            });
          }}
        />
      ) : null}
    </div>
  );
};
