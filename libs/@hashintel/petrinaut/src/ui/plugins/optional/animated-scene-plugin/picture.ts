/**
 * The picture of an animated scene on one canvas.
 *
 * It reads each state it is given into `SceneMotion`, and asks for another
 * draw for as long as a node is on its way. It takes the pointer to move the
 * view, and to say what the element under it has as its tooltip.
 *
 * This module brings the 3D library with it: the plugin loads it with the
 * first canvas.
 */
import { colorOf } from "./color";
import { lightSliders, withSlider } from "./light-sliders";
import { isOnOtherSite, modelNotices, modelStore } from "./model-store";
import {
  dragOrbit,
  homeOrbit,
  isHomeOrbit,
  panOrbit,
  wheelOrbit,
  zoomOrbit,
} from "./orbit";
import { readSceneState } from "./read-scene-state";
import {
  disposeScene,
  drawScene,
  isDarkScene,
  lightBaseOf,
  tooltipAt,
  viewOffsetAt,
  withinReach,
} from "./renderer";
import { isOriginalLight, lightPresets, originalLight } from "./scene-light";
import { SceneMotion } from "./scene-motion";

import type {
  DrawVisualizer,
  VisualizerFrame,
  VisualizerNotice,
  VisualizerState,
  VisualizerSurface,
} from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";
import type { Orbit } from "./orbit";
import type {
  SceneCamera,
  SceneModels,
  SceneNode,
  VisualizerScene,
} from "./scene";
import type { LightBase, SceneLight } from "./scene-light";
import type { SceneLook } from "./scene-look";
import type { SceneKey, SceneState } from "./scene-motion";
import type { ReadableStore } from "@hashintel/petrinaut-core";

/** Limit a model's fade step, not the motion of the simulation. */
const longestStep = 0.1;

/**
 * How long light has to stay as it is, in milliseconds, before a hall takes
 * its reflection again: taking it costs more than a frame.
 */
const settleTime = 300;

/** What light controls offer before the first realistic draw says what the look's light is. */
const unknownBase: LightBase = { limits: "open", height: 45 };

/** How long a model that arrives takes to fade in, in seconds. */
const fadeTime = 0.25;

type Point = { readonly x: number; readonly y: number };

/** How much closer one press of a zoom button moves. */
const zoomStep = 1.5;

/** How far each arrow key moves the view, in pixels. */
const arrows: ReadonlyMap<string, Point> = new Map([
  ["ArrowLeft", { x: -40, y: 0 }],
  ["ArrowRight", { x: 40, y: 0 }],
  ["ArrowUp", { x: 0, y: -40 }],
  ["ArrowDown", { x: 0, y: 40 }],
]);

/**
 * The longest the loading screen stays, in milliseconds. A file can take
 * forever, and what did arrive is worth seeing.
 */
const longestCover = 10_000;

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

/**
 * What there is to say about the files of the models a scene shows, and the
 * hosts to allow for all it declares: a request for permission that waited for
 * a model to show would tell its host when it did.
 */
const describeModels = (
  models: SceneModels,
  declared: SceneModels,
): VisualizerNotice[] => {
  const states = modelStore.getStates();
  const { blockedHosts } = modelNotices(declared, states);
  const { failures } = modelNotices(models, states);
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

/**
 * `nodes` without the ones in a layer of `hidden`. Each node carries its own
 * layer or its group's, so a group draws nothing itself and is looked into: a
 * node that names another layer stays, wherever its key lifted it.
 */
const withoutLayers = (
  nodes: readonly SceneNode[],
  hidden: ReadonlySet<string>,
): readonly SceneNode[] =>
  hidden.size === 0
    ? nodes
    : nodes.flatMap((node): SceneNode[] => {
        if (node.kind === "group") {
          return [{ ...node, children: withoutLayers(node.children, hidden) }];
        }
        return node.layer !== undefined && hidden.has(node.layer) ? [] : [node];
      });

/** `scene` as `camera` sees it: its view in place of the root's, and its layers left out. */
const throughCamera = (
  scene: VisualizerScene,
  camera: SceneCamera | undefined,
): VisualizerScene =>
  camera
    ? {
        options: {
          ...scene.options,
          projection: camera.projection ?? scene.options.projection,
          camera: camera.camera ?? scene.options.camera,
          target: camera.target ?? scene.options.target,
        },
        nodes: withoutLayers(scene.nodes, camera.hide),
      }
    : scene;

const betweenOf = (one: Point, other: Point): Point => ({
  x: (one.x + other.x) / 2,
  y: (one.y + other.y) / 2,
});

export const mountAnimatedScene = (
  {
    canvas,
    signal,
    redraw,
    notify,
    showTooltip,
    showProgress,
    showChoice,
    showViewControls,
    showLightControls,
  }: VisualizerSurface,
  look: ReadableStore<SceneLook>,
  lighting: ReadableStore<SceneLight> & { set: (next: SceneLight) => void },
): DrawVisualizer<AnimatedSceneProgram> => {
  const { style } = canvas;
  const motion = new SceneMotion();
  let orbit = homeOrbit;
  const moveTo = (next: Orbit) => {
    orbit = withinReach(canvas, orbit, next);
  };
  const navigable = () => motion.options.navigation === "orbit";

  let last: VisualizerFrame<AnimatedSceneProgram> | null = null;
  /** When the last draw was, while a node is on its way. */
  let movedAt: number | null = null;

  /** Why a state or an exit pose could not be drawn. */
  let unread: string | null = null;
  let duplicateKeys: readonly SceneKey[] = [];
  /** What the last draw left out. */
  let undrawn: string | null = null;
  /** What was last told, to tell it again only when it changes. */
  let told = "";

  const tell = (
    models: SceneModels,
    declared: SceneModels,
    missingModel: string | null,
  ) => {
    const notices = [
      ...[unread, describeDuplicates(duplicateKeys), undrawn, missingModel]
        .filter((message) => message !== null)
        .map((message): VisualizerNotice => ({ message })),
      ...describeModels(models, declared),
    ];
    const telling = notices.map(({ message }) => message).join("\n");
    if (telling !== told) {
      told = telling;
      notify(notices);
    }
  };

  /** The files this picture waited for, which fade in when they arrive. */
  const awaited = new Set<string>();
  /** How much of each model that has just arrived shows, from 0 to 1. */
  const arriving = new Map<string, number>();
  let fadedAt = 0;
  const fadeIn = (urls: ReadonlySet<string>, now: number, animate: boolean) => {
    const passed = Math.min((now - fadedAt) / 1000, longestStep);
    fadedAt = now;
    for (const [url, shown] of arriving) {
      const next = shown + passed / fadeTime;
      if (!animate || next >= 1 || !urls.has(url)) {
        arriving.delete(url);
      } else {
        arriving.set(url, next);
      }
    }
    for (const url of urls) {
      const status = modelStore.getStates().get(url)?.status;
      if (status === "loading") {
        awaited.add(url);
      } else if (awaited.delete(url) && status === "ready" && animate) {
        arriving.set(url, 0);
      }
    }
  };

  /** Whether the loading screen had its turn. It never comes back over a scene in use. */
  let opened = false;
  let covered = false;
  let coverTimer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => clearTimeout(coverTimer), {
    once: true,
  });
  /** Says how many of the files on screen are here. Whether a screen covers the scene. */
  const tellProgress = (urls: ReadonlySet<string>): boolean => {
    const statuses = [...urls].map(
      (url) => modelStore.getStates().get(url)?.status,
    );
    // A file that waits for the person's word is not on its way.
    const total = statuses.filter((status) => status !== "blocked").length;
    const left = statuses.filter((status) => status === "loading").length;
    if (left === 0) {
      // Files that wait for the person's word come later, behind the screen too.
      opened ||= !statuses.includes("blocked");
      clearTimeout(coverTimer);
      coverTimer = undefined;
      showProgress(null);
      return false;
    }
    const cover = look.get().loadingScreen && !opened;
    if (!opened) {
      coverTimer ??= setTimeout(() => {
        opened = true;
        redraw();
      }, longestCover);
    }
    showProgress({
      label: "Loading models",
      done: total - left,
      total,
      cover,
    });
    return cover;
  };

  /** The camera the person picked, by name. Until then, the scene's first. */
  let picked: string | null = null;
  /** The choice of cameras last offered, to offer it again only when it changes. */
  let offered = "";
  /** The name of the camera to look through: `undefined` for the root's view. */
  const cameraInUse = (): string | undefined => {
    const { cameras } = motion.options;
    return picked !== null && cameras?.has(picked)
      ? picked
      : cameras?.keys().next().value;
  };
  const offerCameras = (dark: boolean) => {
    const names = [...(motion.options.cameras?.keys() ?? [])];
    const selected = cameraInUse();
    // Names are the code's: any text, line breaks included.
    const offering =
      names.length > 1 ? JSON.stringify([dark, selected, ...names]) : "";
    if (offering !== offered) {
      offered = offering;
      showChoice(
        selected !== undefined && names.length > 1
          ? {
              label: "Camera",
              options: names,
              selected,
              dark,
              select: (name) => {
                picked = name;
                orbit = homeOrbit;
                redraw();
              },
            }
          : null,
      );
    }
  };

  /** Whether a plain drag moves the view, and one with Shift turns it. */
  let dragMoves = false;
  const restingCursor = () =>
    navigable() ? (dragMoves ? "move" : "grab") : "";
  /** What the view controls last offered show, to offer them again only when it changes. */
  let controlled = "";
  const offerViewControls = (dark: boolean) => {
    const moved = navigable() ? !isHomeOrbit(orbit) : null;
    const controlling = moved === null ? "" : `${moved} ${dragMoves} ${dark}`;
    if (controlling === controlled) {
      return;
    }
    controlled = controlling;
    const zoomBy = (factor: number) => {
      moveTo(zoomOrbit(orbit, factor));
      redraw();
    };
    showViewControls(
      moved === null
        ? null
        : {
            dark,
            dragMoves,
            setDragMoves: (moves) => {
              dragMoves = moves;
              redraw();
            },
            zoomIn: () => zoomBy(zoomStep),
            zoomOut: () => zoomBy(1 / zoomStep),
            reset: moved
              ? () => {
                  orbit = homeOrbit;
                  redraw();
                }
              : null,
          },
    );
  };

  /** Where each pointer that drags is, in the browser's window. */
  const dragging = new Map<number, Point>();
  /** Whether the drag is of fingers. Only a finger joins it, and only one. */
  let touching = false;
  /** Whether a drag of one pointer moves the view sideways, and does not turn it. */
  let panning = false;
  const offsetAt = ({ x, y }: Point) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return viewOffsetAt(canvas, (x - left) / width, (y - top) / height);
  };
  const panBetween = (from: Point, to: Point) => {
    moveTo(panOrbit(orbit, offsetAt(from), offsetAt(to)));
  };
  /** Where the pointer rests over the picture, in the browser's window. */
  let pointed: { x: number; y: number } | null = null;
  const describePointed = () => {
    if (!pointed || dragging.size > 0) {
      showTooltip(null);
      return;
    }
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const x = pointed.x - left;
    const y = pointed.y - top;
    // A canvas that shrinks from under a resting pointer is not told it left.
    const inside = x >= 0 && x < width && y >= 0 && y < height;
    const tooltip = inside ? tooltipAt(canvas, x / width, y / height) : null;
    if (!tooltip) {
      showTooltip(null);
      return;
    }
    const { text, around } = tooltip;
    showTooltip({
      text,
      x,
      y,
      ...(around && {
        around: {
          left: around.left * width,
          right: around.right * width,
          top: around.top * height,
          bottom: around.bottom * height,
        },
      }),
    });
  };
  const listening = { signal };
  const { ownerDocument } = canvas;

  // Background time is not a slow foreground frame. Resume the clock when
  // the tab returns, without limiting how far an ordinary draw can advance.
  ownerDocument.addEventListener(
    "visibilitychange",
    () => {
      movedAt =
        !ownerDocument.hidden && motion.moving ? performance.now() : null;
      if (movedAt !== null) {
        redraw();
      }
    },
    listening,
  );

  canvas.addEventListener(
    "keydown",
    (event) => {
      if (
        !navigable() ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented
      ) {
        return;
      }
      const arrow = arrows.get(event.key);
      if (arrow && event.shiftKey) {
        panBetween(arrow, { x: 0, y: 0 });
        event.preventDefault();
        event.stopPropagation();
        redraw();
        return;
      }
      switch (event.key) {
        case "ArrowLeft":
        case "ArrowRight":
          orbit = dragOrbit(orbit, event.key === "ArrowLeft" ? -20 : 20, 0);
          break;
        case "ArrowUp":
        case "ArrowDown":
          orbit = dragOrbit(orbit, 0, event.key === "ArrowUp" ? -20 : 20);
          break;
        case "+":
        case "-":
          orbit = wheelOrbit(orbit, {
            deltaY: event.key === "+" ? -32 : 32,
            deltaMode: 0,
          });
          break;
        case "Home":
          orbit = homeOrbit;
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      redraw();
    },
    listening,
  );
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      const touch = event.pointerType === "touch";
      const joins = touch && touching && dragging.size === 1;
      if (
        !navigable() ||
        (event.button !== 0 && event.button !== 2) ||
        (dragging.size > 0 && !joins)
      ) {
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      dragging.set(event.pointerId, { x: event.clientX, y: event.clientY });
      touching = touch;
      panning = event.button === 2 || event.shiftKey !== dragMoves;
      style.cursor = "grabbing";
      describePointed();
    },
    listening,
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      const from = dragging.get(event.pointerId);
      if (dragging.size > 0 && !from) {
        return;
      }
      const to = { x: event.clientX, y: event.clientY };
      // A finger does not hover, and covers what it is on.
      if (event.pointerType !== "touch") {
        pointed = to;
      }
      if (!from) {
        describePointed();
        return;
      }
      dragging.set(event.pointerId, to);
      const other = [...dragging].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        // Two fingers hold the scene between them: it follows their middle,
        // and grows as they part.
        const middle = betweenOf(to, other);
        panBetween(betweenOf(from, other), middle);
        const before = Math.hypot(from.x - other.x, from.y - other.y);
        const after = Math.hypot(to.x - other.x, to.y - other.y);
        if (before > 0 && after > 0) {
          moveTo(zoomOrbit(orbit, after / before, offsetAt(middle)));
        }
      } else if (panning) {
        panBetween(from, to);
      } else {
        orbit = dragOrbit(orbit, to.x - from.x, to.y - from.y);
      }
      redraw();
    },
    listening,
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      pointed = null;
      describePointed();
    },
    listening,
  );
  // It comes after `pointerup` and `pointercancel` alike.
  canvas.addEventListener(
    "lostpointercapture",
    (event) => {
      dragging.delete(event.pointerId);
      if (dragging.size === 0) {
        style.cursor = restingCursor();
      }
      describePointed();
    },
    listening,
  );
  // The right button moves the view, so its menu would open over every drag.
  canvas.addEventListener(
    "contextmenu",
    (event) => {
      if (navigable()) {
        event.preventDefault();
      }
    },
    listening,
  );
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (navigable()) {
        event.preventDefault();
        moveTo(
          wheelOrbit(
            orbit,
            event,
            offsetAt({ x: event.clientX, y: event.clientY }),
          ),
        );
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
  const requestModels = modelStore.subscribe(redraw, signal);
  /** The files on other sites that the code declares. */
  let elsewhere: readonly string[] = [];
  // The canvas can be gone by the time this module has loaded.
  if (!signal.aborted) {
    signal.addEventListener("abort", look.subscribe(redraw), {
      once: true,
    });
  }
  signal.addEventListener("abort", () => disposeScene(canvas), { once: true });
  /** The light once it stopped changing, which is what a hall reflects. */
  let settledLight = lighting.get();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => clearTimeout(settleTimer), {
    once: true,
  });
  /** What the light controls last offered show, to offer them again only when it changes. */
  let lit = "";
  /** Offers light controls while the look is realistic, which is the only look they turn. */
  const offerLightControls = (dark: boolean) => {
    const light = lighting.get();
    const base = lightBaseOf(canvas) ?? unknownBase;
    const offering = look.get().realisticMaterials
      ? JSON.stringify([light, base, dark])
      : "";
    if (offering === lit) {
      return;
    }
    lit = offering;
    showLightControls(
      offering === ""
        ? null
        : {
            dark,
            presets: lightPresets.map(({ preset }) => preset ?? ""),
            preset: light.preset,
            choosePreset: (name) => {
              const chosen = lightPresets.find(({ preset }) => preset === name);
              if (chosen) {
                lighting.set(chosen);
              }
            },
            sliders: lightSliders(light, base),
            set: (id, value) =>
              lighting.set(withSlider(lighting.get(), id, value)),
            reset:
              isOriginalLight(light) && light.haze === 0
                ? null
                : () => lighting.set(originalLight),
          },
    );
  };
  if (!signal.aborted) {
    signal.addEventListener(
      "abort",
      lighting.subscribe((light) => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          settledLight = light;
          redraw();
        }, settleTime);
        // At once, not with the next draw: a key held on a slider moves it
        // from the value it reached, not the one the last frame showed.
        // Only a picture that offered them: one yet to draw knows nothing of its light.
        if (lit !== "") {
          offerLightControls(isDarkScene(canvas));
        }
        redraw();
      }),
      { once: true },
    );
  }

  return (frame) => {
    const { compiled, size, state, firings, animate, speed } = frame;

    // A later firing or resize in this draw must not hide a failed exit.
    let exitError: string | null = null;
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
        duplicateKeys = scene.duplicateKeys;
        try {
          take(scene.state);
        } catch (error) {
          // A departing node's exit can fail after some tracks have changed.
          // The incoming scene itself is valid.
          motion.settle(scene.state);
          exitError = error instanceof Error ? error.message : String(error);
        }
        unread = exitError;
      } catch (error) {
        // The incoming state cannot be drawn. Keep the previous scene.
        unread = error instanceof Error ? error.message : String(error);
      }
    };

    const sameCode = compiled === last?.compiled;
    const wasNavigable = navigable();
    const now = performance.now();
    if (!animate) {
      read(state, [], (scene) => motion.settle(scene));
    } else {
      const passed =
        movedAt === null || ownerDocument.hidden ? 0 : (now - movedAt) / 1000;
      motion.advance(passed * speed);
      // Compare both sides of a firing at the same size. Otherwise the
      // first firing also animates anything the resize added or removed.
      const resized = size !== last?.size;
      if (last && resized && firings.length > 0) {
        read(last.state, [], (scene) => motion.drift(scene));
      }
      for (const { transitions, state: left } of firings) {
        read(left, transitions, (scene) => motion.follow(scene, transitions));
      }
      const shown = firings.at(-1)?.state ?? last?.state;
      if (state !== shown || (resized && firings.length === 0)) {
        read(state, [], (scene) => motion.drift(scene));
      }
    }
    last = frame;

    if (navigable() !== wasNavigable) {
      if (navigable()) {
        canvas.setAttribute("tabindex", "0");
        canvas.setAttribute("role", "application");
        canvas.setAttribute(
          "aria-label",
          "3D scene. Use arrow keys to rotate, Shift with arrow keys to move, plus and minus to zoom, and Home to reset.",
        );
      } else {
        canvas.removeAttribute("tabindex");
        canvas.removeAttribute("role");
        canvas.removeAttribute("aria-label");
      }
    }
    if (!navigable()) {
      orbit = homeOrbit;
      for (const pointer of dragging.keys()) {
        canvas.releasePointerCapture(pointer);
      }
      dragging.clear();
    }
    style.touchAction = navigable() ? "none" : "";
    if (dragging.size === 0) {
      style.cursor = restingCursor();
    }
    // Read the displayed frame, including departing models until their exit ends.
    const scene = motion.scene();
    const models = new Map<string, string>();
    let missingModel: string | null = null;
    const collect = (nodes: readonly SceneNode[]) => {
      for (const node of nodes) {
        if (node.kind === "group") {
          collect(node.children);
        } else if (node.kind === "model") {
          const url = compiled.models.get(node.name);
          if (url !== undefined) {
            models.set(node.name, url);
          } else {
            missingModel ??= `The scene does not declare a model named “${node.name}”. Check the name in models.`;
          }
        }
      }
    };
    collect(scene.nodes);
    // Another site must not learn from a request what the scene shows.
    if (!sameCode) {
      elsewhere = [...compiled.models.values()].filter(isOnOtherSite);
    }
    requestModels([...elsewhere, ...models.values()], sameCode);
    const urls = new Set(models.values());
    const wasCovered = covered;
    covered = tellProgress(urls);
    // The loading screen lifts from models that are all there, not on their way in.
    fadeIn(urls, now, animate && !covered && !wasCovered);
    const cameraName = cameraInUse();
    const camera =
      cameraName === undefined
        ? undefined
        : motion.options.cameras?.get(cameraName);
    const light = lighting.get();
    undrawn = drawScene(canvas, {
      scene: throughCamera(scene, camera),
      // A viewer the code does not place stands back for what stays, so the
      // view holds still while the rest moves.
      fitTo: camera ? withoutLayers(motion.fixed, camera.hide) : motion.fixed,
      hidden: camera?.hide,
      models,
      declared: compiled.models,
      modelStates: modelStore.getStates(),
      arriving,
      orbit,
      look: look.get(),
      light,
      settledLight,
      pixelRatio: size.pixelRatio,
    });
    const dark = isDarkScene(canvas);
    offerCameras(dark);
    offerViewControls(dark);
    offerLightControls(dark);
    tell(models, compiled.models, missingModel);
    // The state, the camera or a move can have changed what the pointer is on.
    describePointed();

    movedAt = motion.moving && !ownerDocument.hidden ? now : null;
    if (motion.moving || arriving.size > 0) {
      redraw();
    }
  };
};
