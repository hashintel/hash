import { use, useEffect, useEffectEvent, useRef } from "react";

import { getBoundsOfCenteredBoxes, type Size } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { nodesShowing } from "../canvas-scene";
import {
  clearanceOf,
  fitSceneViewport,
  fitViewportToBounds,
  revealBounds,
} from "../canvas-viewport";

import type { CanvasInsets } from "../../../shared/use-canvas-insets";
import type { TourStep } from "../../../tour/tour-player";
import type { CanvasController, CanvasViewport } from "../canvas-renderer";
import type { CanvasScene } from "../canvas-scene";

/**
 * The clearance of the objects of a step: room for the card of the tour under
 * them, up to a third of the height the panels leave.
 */
const stepClearanceOf = (insets: CanvasInsets, { height }: Size) => {
  const { top = 0, bottom = 0, ...sides } = clearanceOf(insets);
  const cardRoom = Math.min(180, Math.max(0, height - top - bottom) / 3);

  return { ...sides, top, bottom: bottom + cardRoom };
};

const isSameViewport = (a: CanvasViewport, b: CanvasViewport) =>
  Math.abs(a.x - b.x) < 1 &&
  Math.abs(a.y - b.y) < 1 &&
  Math.abs(a.zoom - b.zoom) < 0.001;

/**
 * Brings the objects of each step of a tour into view.
 *
 * The camera pans as little as it can, zooms out only for objects that do not
 * fit, and shows the whole net for a step without objects. When the tour ends
 * the camera goes back to where the tour found it, unless the person has moved
 * it since the last step.
 */
export const useTourCamera = ({
  controller,
  scene,
  containerSize,
  insets,
  minZoom,
}: {
  controller: CanvasController;
  scene: CanvasScene;
  containerSize: Size;
  insets: () => CanvasInsets;
  minZoom: number;
}) => {
  const tours = use(TourPlayerContext);
  const { activeComponentId } = use(ActiveNetContext);
  /** Where the tour found the camera, and where it last sent it. */
  const borrowedRef = useRef<{
    from: CanvasViewport;
    to: CanvasViewport;
  } | null>(null);

  const viewportFor = (
    { items }: TourStep,
    viewport: CanvasViewport,
  ): CanvasViewport | null => {
    const clearance = stepClearanceOf(insets(), containerSize);
    if (items.length === 0) {
      return fitSceneViewport(
        getBoundsOfCenteredBoxes(scene.nodes),
        containerSize,
        clearance,
      );
    }
    const bounds = getBoundsOfCenteredBoxes(
      nodesShowing(scene, new Set(items.map(({ id }) => id))),
    );
    if (!bounds) {
      return null;
    }
    const fitted = fitViewportToBounds(
      bounds,
      containerSize,
      minZoom,
      viewport.zoom,
      0,
      clearance,
    );

    return fitted.zoom < viewport.zoom
      ? fitted
      : revealBounds({
          bounds,
          viewport,
          container: containerSize,
          insets: clearance,
          minZoom,
        });
  };

  const follow = useEffectEvent(() => {
    const step = tours.running.get()?.step;
    const borrowed = borrowedRef.current;
    const at = controller.getRestViewport();
    if (step) {
      const to = viewportFor(step, at) ?? at;
      borrowedRef.current = { from: borrowed?.from ?? at, to };
      controller.setViewport(to, { animate: true });
    } else if (borrowed) {
      borrowedRef.current = null;
      if (isSameViewport(at, borrowed.to)) {
        controller.setViewport(borrowed.from, { animate: true });
      }
    }
  });

  // Again when the canvas shows another net: a tour can start before the net
  // of its objects has rendered. Not `useStore`: a render of the canvas renders
  // every node and arc.
  useEffect(() => {
    follow();

    return tours.running.subscribe(() => follow());
  }, [tours, activeComponentId]);
};
