import { use, useEffect, useEffectEvent, useRef } from "react";

import {
  getBoundsOfCenteredBoxes,
  getMinZoomForBounds,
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
import { WindowFramesContext } from "../../shared/window-frames";
import { nodesShowing } from "../canvas-scene";
import {
  clearAreaOf,
  fitViewportToBounds,
  insetsAround,
  revealBounds,
  type ScreenArea,
} from "../canvas-viewport";

import type { TourStep } from "../../../tour/tour-player";
import type { CanvasController, CanvasViewport } from "../canvas-renderer";
import type { CanvasScene } from "../canvas-scene";

/** What the card of the tour takes beside the objects, with the gap between them. */
const cardRoom = { width: 320, height: 180 };

/**
 * The part of the clear area left for the objects of a step: over the card of
 * the tour, or to the left of it where the area is too low for both.
 */
const areaBesideCard = (area: ScreenArea): ScreenArea => {
  const width = area.right - area.left;
  const height = Math.max(0, area.bottom - area.top);
  const isLow = height < 330 && width >= 2 * cardRoom.width;

  return isLow
    ? { ...area, right: area.right - cardRoom.width }
    : { ...area, bottom: area.bottom - Math.min(cardRoom.height, height / 3) };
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
 * fit, and shows the whole net for a step without objects. It keeps them clear
 * of the panels and of the windows, as far as those leave room. When the tour
 * ends the camera goes back to where the tour found it, unless the person has
 * moved it since the last step.
 */
export const useTourCamera = ({
  controller,
  scene,
  canvas,
  containerSize,
  insets,
  minZoom,
}: {
  controller: CanvasController;
  scene: CanvasScene;
  /** The element the scene is drawn in, for where the windows are over it. */
  canvas: () => Element | null;
  containerSize: Size;
  insets: () => CanvasInsets;
  minZoom: number;
}) => {
  const tours = use(TourPlayerContext);
  const windows = use(WindowFramesContext);
  const { activeComponentId } = use(ActiveNetContext);
  /** Where the tour found the camera, where its step did, and where it last sent it. */
  const borrowedRef = useRef<{
    from: CanvasViewport;
    stepFrom: CanvasViewport;
    to: CanvasViewport;
  } | null>(null);

  const viewportFor = (
    { items }: TourStep,
    viewport: CanvasViewport,
  ): CanvasViewport | null => {
    const { x = 0, y = 0 } = canvas()?.getBoundingClientRect() ?? {};
    const clearArea = clearAreaOf(
      { x, y, ...containerSize },
      insets(),
      windows.boxes(),
    );
    const clearance = insetsAround(areaBesideCard(clearArea), containerSize);
    const bounds = getBoundsOfCenteredBoxes(
      items.length === 0
        ? scene.nodes
        : nodesShowing(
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
    // `minZoom` follows the net with a delay, and a step can open another net.
    const lowestZoom = Math.min(
      minZoom,
      getMinZoomForBounds(bounds, containerSize),
    );
    const fitted = fitViewportToBounds(
      bounds,
      containerSize,
      lowestZoom,
      viewport.zoom,
      0,
      clearance,
    );

    return fitted.zoom < viewport.zoom
      ? fitted
      : (revealBounds({
          bounds,
          viewport,
          container: containerSize,
          insets: clearance,
          minZoom: lowestZoom,
        }) ?? viewport);
  };

  const showStep = (
    step: TourStep,
    from: CanvasViewport,
    stepFrom: CanvasViewport,
  ) => {
    const to = viewportFor(step, stepFrom);
    if (to) {
      borrowedRef.current = { from, stepFrom, to };
      if (!isSameViewport(controller.getRestViewport(), to)) {
        controller.setViewport(to, { animate: true });
      }
    }
  };

  const follow = useEffectEvent(() => {
    const step = tours.running.get()?.step;
    const borrowed = borrowedRef.current;
    const at = controller.getRestViewport();
    if (step) {
      // For a step with nothing on the canvas the camera stays, and so does
      // where the tour last sent it: a camera the person moved before this step
      // is still theirs when the tour ends.
      borrowedRef.current = borrowed ?? { from: at, stepFrom: at, to: at };
      showStep(step, borrowed?.from ?? at, at);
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
    if (tours.running.get() === null) {
      // A tour that ended while the canvas was hidden leaves the camera, as it
      // leaves the net.
      borrowedRef.current = null;
    } else {
      follow();
    }

    return tours.running.subscribe(() => follow());
  }, [tours, activeComponentId]);

  // What covers or sizes the canvas changes during a step: a panel that slides
  // or is dragged, a window that opens or closes, an editor that is resized. A
  // tour can start while the Properties panel still closes, and its plugin can
  // open a window beside a step. The camera goes to where it would be had the
  // step started now, and one the person moved stays.
  const followCover = useEffectEvent(() => {
    const step = tours.running.get()?.step;
    const borrowed = borrowedRef.current;
    if (
      step &&
      borrowed &&
      isSameViewport(controller.getRestViewport(), borrowed.to)
    ) {
      showStep(step, borrowed.from, borrowed.stepFrom);
    }
  });
  useEffect(() => watch(insets, () => followCover(), sameInsets), [insets]);
  useEffect(() => windows.subscribe(() => followCover()), [windows]);
  useEffect(() => followCover(), [containerSize.width, containerSize.height]);
};
