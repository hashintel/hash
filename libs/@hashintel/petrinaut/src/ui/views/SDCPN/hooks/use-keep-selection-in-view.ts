import { useEffect, useEffectEvent, useRef } from "react";

import { getBoundsOfCenteredBoxes, type Size } from "@hashintel/petrinaut-core";

import { useEditorState } from "../../../../react/state/editor-context";
import { usePanelTarget } from "../../../../react/state/use-selection";
import { watch } from "../../../shared/readings";
import {
  sameInsets,
  type CanvasInsets,
} from "../../../shared/use-canvas-insets";
import { nodesShowing } from "../canvas-scene";
import {
  clearanceOf,
  isScenePointInView,
  revealBounds,
} from "../canvas-viewport";

import type { CanvasController } from "../canvas-renderer";
import type { CanvasScene } from "../canvas-scene";

/** The canvas's size and how much of each edge the panels cover. */
type Frame = Size & CanvasInsets;

const sameFrame = (a: Frame, b: Frame) =>
  a.width === b.width &&
  a.height === b.height &&
  a.left === b.left &&
  a.right === b.right &&
  a.bottom === b.bottom;

/**
 * Keeps the selection where the user can see it.
 *
 * - Selecting a single item, on the canvas or anywhere else, slides it into
 *   view when a panel covers it or it is off screen. A multiple selection,
 *   made with a drag on the canvas, never moves the camera.
 * - When a panel opens or resizes, or the canvas itself does, a selection
 *   that was in view stays in view: the camera pans just far enough to clear
 *   the panel. A selection the user had panned away from is left alone.
 *
 * Moves go through the controller's camera, which retargets, so a splitter
 * drag can ask for a new position on every frame without stutter. Each move
 * is worked out from where the camera will rest, not from where a move under
 * way has got to: a panel dragged faster than the camera follows must not
 * read as the user panning away, and a second selection must not leave the
 * camera heading for the first.
 */
export const useKeepSelectionInView = ({
  controller,
  scene,
  containerSize: { width, height },
  insets,
  minZoom,
}: {
  controller: CanvasController;
  scene: CanvasScene;
  containerSize: Size;
  /** A reading of the panel sizes, so a panel drag moves the camera without rendering the canvas. */
  insets: () => CanvasInsets;
  minZoom: number;
}) => {
  const selection = useEditorState((editor) => editor.selection);
  const target = usePanelTarget();
  const soleSelectedId = target.kind === "single" ? target.item.id : undefined;

  /** `visibleIn` limits the move to a selection in view within that frame. */
  const reveal = useEffectEvent((frame: Frame, visibleIn?: Frame) => {
    const bounds = getBoundsOfCenteredBoxes(nodesShowing(scene, selection));
    if (!bounds) {
      return;
    }
    const viewport = controller.getRestViewport();
    const centre = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    if (
      visibleIn &&
      !isScenePointInView(centre, viewport, visibleIn, clearanceOf(visibleIn))
    ) {
      return;
    }
    const next = revealBounds({
      bounds,
      viewport,
      container: frame,
      insets: clearanceOf(frame),
      minZoom,
    });
    if (next) {
      controller.setViewport(next, { animate: true });
    }
  });

  const lastRef = useRef<{
    soleSelectedId: string | undefined;
    frame: Frame;
  } | null>(null);

  /** Moves the camera for what changed since the last look. */
  const follow = useEffectEvent(() => {
    const last = lastRef.current;
    const frame: Frame = { width, height, ...insets() };
    lastRef.current = { soleSelectedId, frame };
    // What the canvas opened with stays put: the saved viewport already
    // frames that selection as the user left it.
    if (last === null) {
      return;
    }
    if (soleSelectedId !== last.soleSelectedId) {
      if (soleSelectedId !== undefined) {
        reveal(frame);
      }
    } else if (!sameFrame(frame, last.frame)) {
      reveal(frame, last.frame);
    }
  });

  // A change React renders: the selection, the canvas size, or which panels
  // are open, which gives a new insets function.
  useEffect(() => {
    follow();
  }, [soleSelectedId, width, height, insets]);

  // A panel drag: the insets change and nothing renders.
  useEffect(() => watch(insets, () => follow(), sameInsets), [insets]);
};
