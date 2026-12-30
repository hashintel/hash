import { use, useEffect, useEffectEvent, useRef } from "react";

import {
  getBoundsOfCenteredBoxes,
  type SelectionItem,
  type Size,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { watch } from "../../../shared/readings";
import {
  type CanvasInsets,
  sameInsets,
} from "../../../shared/use-canvas-insets";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { nodesShowing } from "../canvas-scene";
import {
  clearanceOf,
  fitSceneViewport,
  fitViewportToBounds,
  revealBounds,
} from "../canvas-viewport";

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

/** The kinds of object the canvas draws. An object of another kind has no node to bring into view. */
const drawnOnCanvas: ReadonlySet<SelectionItem["type"]> = new Set([
  "place",
  "transition",
  "componentInstance",
  "arc",
  "fusion",
]);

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
      nodesShowing(
        scene,
        new Set(
          items
            .filter(({ type }) => drawnOnCanvas.has(type))
            .map(({ id }) => id),
        ),
      ),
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
      const to = viewportFor(step, at);
      if (to) {
        borrowedRef.current = { from: borrowed?.from ?? at, to };
        controller.setViewport(to, { animate: true });
      } else {
        // Nothing of the step is on the canvas. The camera stays, and so does
        // where the tour last sent it: a camera the person moved before this
        // step is still theirs when the tour ends.
        borrowedRef.current = borrowed ?? { from: at, to: at };
      }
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

  // A panel that slides or is dragged during a step: a tour can start while
  // the Properties panel still closes. A camera the person moved stays.
  const followPanels = useEffectEvent(() => {
    const borrowed = borrowedRef.current;
    if (borrowed && isSameViewport(controller.getRestViewport(), borrowed.to)) {
      follow();
    }
  });
  useEffect(() => watch(insets, () => followPanels(), sameInsets), [insets]);
};
