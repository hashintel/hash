/**
 * The picture of an animated scene on one canvas.
 *
 * It reads each state it is given into `SceneMotion`, and draws on animation
 * frames for as long as a node is on its way. It takes the pointer to turn
 * the view and releases the picture's meshes when the canvas goes away.
 *
 * This module brings the 3D library with it. The plugin loads it with the
 * first canvas (`lazy-picture.ts`).
 */
import {
  modelNotices,
  modelStore,
} from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store";
import {
  dragOrbit,
  homeOrbit,
  wheelOrbit,
} from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/orbit";
import { colorOf } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer";
import { readSceneState } from "./read-scene-state";
import { disposeScene, drawScene } from "./renderer";
import { SceneMotion } from "./scene-motion";

import type {
  VisualizerNotice,
  VisualizerPicture,
  VisualizerSurface,
  VisualizerUpdate,
} from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";
import type { SceneKey } from "./scene-motion";

/**
 * The longest time one frame lets pass, in seconds. A frame that comes late,
 * as the first one of a tab that was away does, moves nothing further.
 */
const longestFrame = 0.1;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const describeDuplicates = (keys: readonly SceneKey[]): string | null => {
  const [first, ...others] = keys;
  if (first === undefined) {
    return null;
  }
  const named =
    others.length === 0
      ? `The key ${String(first)} is on more than one element.`
      : `${keys.length} keys are on more than one element, ${String(first)} among them.`;
  return `${named} A key names one thing in the whole scene, so only the first element moves.`;
};

export const mountAnimatedScene = (
  surface: VisualizerSurface,
): VisualizerPicture<AnimatedSceneProgram> => {
  const { canvas } = surface;
  const motion = new SceneMotion();

  let program: AnimatedSceneProgram | null = null;
  let size = surface.size;
  let orbit = homeOrbit;
  /** Seconds of the run that pass in one second. */
  let speed = 1;
  /** The state last given, to read again at another size. */
  let given: VisualizerUpdate | null = null;

  /** Why the state last given is not the one drawn. */
  let unread: string | null = null;
  let undrawn: string | null = null;
  let duplicateKeys: readonly SceneKey[] = [];
  /** The notices last told, to tell them again only when they change. */
  let told = "";

  const tell = () => {
    const notices: VisualizerNotice[] = [];
    for (const message of [
      unread,
      undrawn,
      describeDuplicates(duplicateKeys),
    ]) {
      if (message !== null) {
        notices.push({ message });
      }
    }
    if (program) {
      const { blockedHosts, failures } = modelNotices(
        program.models,
        modelStore.getSnapshot(),
      );
      for (const host of blockedHosts) {
        // A file on another host waits for the person's word, as it does in
        // the editor's own scenes: fetching it tells that host of this net.
        notices.push({
          message: `This scene draws models stored on ${host}.`,
          action: {
            label: `Load models from ${host}`,
            run: () => modelStore.allowHost(host),
          },
        });
      }
      for (const { name, message } of failures) {
        notices.push({ message: `Model ${name} did not load. ${message}` });
      }
    }
    const telling = notices.map(({ message }) => message).join("\n");
    if (telling !== told) {
      told = telling;
      surface.notify(notices);
    }
  };

  let frame: number | null = null;
  /** When the frame before was drawn, while a node is on its way. */
  let before: number | null = null;

  const draw = () => {
    if (!program) {
      return;
    }
    try {
      drawScene(canvas, {
        scene: motion.scene(),
        // A viewer the code does not place stands back for what stays, so
        // the view holds still while the rest moves.
        fitTo: motion.fixed,
        models: program.models,
        modelStates: modelStore.getSnapshot(),
        orbit,
        size,
        pixelRatio: size.pixelRatio,
      });
      undrawn = null;
    } catch (error) {
      // A browser without WebGL, which is no fault of the code.
      undrawn = messageOf(error);
    }
    tell();
  };

  /**
   * Draws on the next animation frame, once for however many reasons, and
   * on the frames that follow for as long as a node is on its way.
   */
  const redraw = () => {
    frame ??= requestAnimationFrame((now) => {
      frame = null;
      const passed =
        before === null ? 0 : Math.min((now - before) / 1000, longestFrame);
      motion.advance(passed * speed);
      draw();
      if (motion.moving) {
        before = now;
        redraw();
      } else {
        before = null;
      }
    });
  };

  const navigable = () => motion.options.navigation === "orbit";

  const show = (update: VisualizerUpdate, settle: boolean) => {
    if (!program) {
      return;
    }
    const fired = update.event?.transitions ?? [];
    try {
      const { state, duplicateKeys: duplicates } = readSceneState(
        program.view,
        {
          places: update.places,
          parameters: update.parameters,
          width: size.width,
          height: size.height,
        },
        fired,
        colorOf,
      );
      if (settle || !Number.isFinite(update.speed)) {
        motion.settle(state);
      } else if (update.event) {
        motion.follow(state, fired);
      } else {
        // Time passed between two firings of a net with dynamics.
        motion.drift(state);
      }
      unread = null;
      duplicateKeys = duplicates;
    } catch (error) {
      // A value the code computed for this state, which the scene cannot
      // draw. The state before stays on the canvas.
      unread = messageOf(error);
    }
    speed =
      Number.isFinite(update.speed) && update.speed > 0 ? update.speed : 1;
    canvas.style.cursor = navigable() ? "grab" : "";
    canvas.style.touchAction = navigable() ? "none" : "";
    redraw();
  };

  let dragged: { pointer: number; x: number; y: number } | null = null;

  const onPointerDown = (event: PointerEvent) => {
    if (!navigable() || event.button !== 0 || dragged) {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    dragged = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.style.cursor = "grabbing";
  };
  const onPointerMove = (event: PointerEvent) => {
    if (dragged?.pointer !== event.pointerId) {
      return;
    }
    orbit = dragOrbit(
      orbit,
      event.clientX - dragged.x,
      event.clientY - dragged.y,
    );
    dragged = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    redraw();
  };
  const onPointerEnd = (event: PointerEvent) => {
    if (dragged?.pointer !== event.pointerId) {
      return;
    }
    dragged = null;
    canvas.style.cursor = navigable() ? "grab" : "";
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };
  const onWheel = (event: WheelEvent) => {
    if (!navigable()) {
      return;
    }
    event.preventDefault();
    orbit = wheelOrbit(orbit, event);
    redraw();
  };
  const onDoubleClick = () => {
    if (navigable()) {
      orbit = homeOrbit;
      redraw();
    }
  };

  const listeners = new AbortController();
  const listening = { signal: listeners.signal };
  canvas.addEventListener("pointerdown", onPointerDown, listening);
  canvas.addEventListener("pointermove", onPointerMove, listening);
  canvas.addEventListener("pointerup", onPointerEnd, listening);
  canvas.addEventListener("pointercancel", onPointerEnd, listening);
  canvas.addEventListener("wheel", onWheel, { ...listening, passive: false });
  canvas.addEventListener("dblclick", onDoubleClick, listening);
  // A model that arrives, or a host that is allowed, changes what is drawn.
  const stopModels = modelStore.subscribe(redraw);

  return {
    load(next) {
      program = next;
      for (const url of next.models.values()) {
        modelStore.request(url);
      }
    },
    update(update) {
      given = update;
      show(update, update.settle);
    },
    resize(next) {
      size = next;
      // The code can read the size. A scene at rest is read again with it,
      // and one that moves takes it with its next state.
      if (given && !motion.moving) {
        show(given, true);
      } else {
        redraw();
      }
    },
    dispose() {
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      listeners.abort();
      stopModels();
      disposeScene(canvas);
      canvas.style.cursor = "";
      canvas.style.touchAction = "";
    },
  };
};
