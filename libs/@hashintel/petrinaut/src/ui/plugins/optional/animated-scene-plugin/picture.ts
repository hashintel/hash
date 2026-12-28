/**
 * The picture of an animated scene on one canvas.
 *
 * It reads each state it is given into `SceneMotion`, and asks for another
 * draw for as long as a node is on its way. It takes the pointer to turn the
 * view.
 *
 * This module brings the 3D library with it: the plugin loads it with the
 * first canvas.
 */
import { modelNotices, modelStore } from "./model-store";
import { dragOrbit, homeOrbit, wheelOrbit } from "./orbit";
import { readSceneState } from "./read-scene-state";
import { SceneMotion } from "./scene-motion";
import { colorOf, drawScene } from "./scene-renderer";

import type {
  DrawVisualizer,
  VisualizerFrame,
  VisualizerNotice,
  VisualizerState,
  VisualizerSurface,
} from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";
import type { SceneKey, SceneState } from "./scene-motion";

/**
 * The longest time one draw lets pass, in seconds. A draw that comes late, as
 * the first one of a tab that was away does, moves nothing further.
 */
const longestStep = 0.1;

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

/** What there is to say about the files of a scene's models. */
const describeModels = ({
  models,
}: AnimatedSceneProgram): VisualizerNotice[] => {
  const { blockedHosts, failures } = modelNotices(
    models,
    modelStore.getStates(),
  );
  return [
    // A file on another host waits for the person's word: fetching it tells
    // that host that someone opened this net.
    ...blockedHosts.map((host) => ({
      message: `This scene draws models stored on ${host}.`,
      action: {
        label: `Load models from ${host}`,
        run: () => modelStore.allowHost(host),
      },
    })),
    ...failures.map(({ name, message }) => ({
      message: `Model ${name} did not load. ${message}`,
    })),
  ];
};

export const mountAnimatedScene = ({
  canvas,
  signal,
  redraw,
  notify,
}: VisualizerSurface): DrawVisualizer<AnimatedSceneProgram> => {
  const { style } = canvas;
  const motion = new SceneMotion();
  let orbit = homeOrbit;
  const navigable = () => motion.options.navigation === "orbit";

  let last: VisualizerFrame<AnimatedSceneProgram> | null = null;
  /** When the last draw was, while a node is on its way. */
  let movedAt: number | null = null;

  /** Why the state in view is not the one drawn. */
  let unread: string | null = null;
  let duplicateKeys: readonly SceneKey[] = [];
  /** What the last draw left out. */
  let undrawn: string | null = null;
  /** What was last told, to tell it again only when it changes. */
  let told = "";

  const tell = (compiled: AnimatedSceneProgram) => {
    const notices = [
      ...[unread, describeDuplicates(duplicateKeys), undrawn]
        .filter((message) => message !== null)
        .map((message): VisualizerNotice => ({ message })),
      ...describeModels(compiled),
    ];
    const telling = notices.map(({ message }) => message).join("\n");
    if (telling !== told) {
      told = telling;
      notify(notices);
    }
  };

  let dragged: { pointer: number; x: number; y: number } | null = null;
  const listening = { signal };

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (!navigable() || event.button !== 0 || dragged) {
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      dragged = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      style.cursor = "grabbing";
    },
    listening,
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (dragged?.pointer !== event.pointerId) {
        return;
      }
      const { pointer, x, y } = dragged;
      orbit = dragOrbit(orbit, event.clientX - x, event.clientY - y);
      dragged = { pointer, x: event.clientX, y: event.clientY };
      redraw();
    },
    listening,
  );
  // It comes after `pointerup` and `pointercancel` alike.
  canvas.addEventListener(
    "lostpointercapture",
    () => {
      dragged = null;
      style.cursor = navigable() ? "grab" : "";
    },
    listening,
  );
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (navigable()) {
        event.preventDefault();
        orbit = wheelOrbit(orbit, event);
        redraw();
      }
    },
    { ...listening, passive: false },
  );
  canvas.addEventListener(
    "dblclick",
    () => {
      if (navigable()) {
        orbit = homeOrbit;
        redraw();
      }
    },
    listening,
  );
  // A model that arrives, or a host that is allowed, changes what is drawn.
  modelStore.subscribe(redraw, signal);
  /** Ends the asking for the models of the program drawn last. */
  let asking: AbortController | null = null;
  signal.addEventListener("abort", () => asking?.abort(), { once: true });

  return (frame) => {
    const { compiled, size, state, firings, animate, speed } = frame;
    if (compiled !== last?.compiled) {
      const before = asking;
      asking = new AbortController();
      for (const url of compiled.models.values()) {
        modelStore.request(url, asking.signal);
      }
      // Only now, so a model both programs draw stays.
      before?.abort();
    }

    /** Hands `take` the scene of one state of the net, left by the firing of `fired`. */
    const read = (
      { places, parameters }: VisualizerState,
      fired: readonly string[],
      take: (scene: SceneState) => void,
    ) => {
      try {
        const scene = readSceneState(
          compiled.view,
          { places, parameters, width: size.width, height: size.height },
          fired,
          colorOf,
        );
        take(scene.state);
        duplicateKeys = scene.duplicateKeys;
        unread = null;
      } catch (error) {
        // A value the code computed for this state, which the scene cannot
        // draw. The state before stays on the canvas.
        unread = error instanceof Error ? error.message : String(error);
      }
    };

    const now = performance.now();
    if (!animate) {
      read(state, [], (scene) => motion.settle(scene));
    } else {
      const passed = movedAt === null ? 0 : (now - movedAt) / 1000;
      motion.advance(Math.min(passed, longestStep) * speed);
      for (const { transitions, state: left } of firings) {
        read(left, transitions, (scene) => motion.follow(scene, transitions));
      }
      const shown = firings.at(-1)?.state ?? last?.state;
      if (state !== shown || size !== last?.size) {
        read(state, [], (scene) => motion.adjust(scene));
      }
    }
    last = frame;

    style.touchAction = navigable() ? "none" : "";
    if (!dragged) {
      style.cursor = navigable() ? "grab" : "";
    }
    undrawn = drawScene(canvas, {
      scene: motion.scene(),
      // A viewer the code does not place stands back for what stays, so the
      // view holds still while the rest moves.
      fitTo: motion.fixed,
      models: compiled.models,
      modelStates: modelStore.getStates(),
      orbit,
      pixelRatio: size.pixelRatio,
    });
    tell(compiled);

    movedAt = motion.moving ? now : null;
    if (motion.moving) {
      redraw();
    }
  };
};
