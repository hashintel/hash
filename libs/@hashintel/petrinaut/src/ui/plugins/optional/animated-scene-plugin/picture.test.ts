/** @vitest-environment jsdom */
import { Box3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { compileScene, placesOf } from "./animated-scene.test-helpers";
import { modelStore } from "./model-store";
import { homeOrbit } from "./orbit";
import { mountAnimatedScene } from "./picture";
import { disposeScene, drawScene, isDarkScene, tooltipAt } from "./renderer";
import { originalLight } from "./scene-light";

import type {
  VisualizerChoice,
  VisualizerLightControls,
  VisualizerFrame,
  VisualizerNotice,
  VisualizerProgress,
  VisualizerState,
  VisualizerTooltip,
  VisualizerViewControls,
} from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";
import type { ModelState } from "./model-store";
import type { Orbit } from "./orbit";
import type { SceneNode } from "./scene";

// The renderer needs WebGL, and reads colours through a canvas. Neither is
// here, and neither is what a picture is: it decides what to draw, and when.
vi.mock("./renderer", () => ({
  drawScene: vi.fn(),
  disposeScene: vi.fn(),
  isDarkScene: vi.fn(() => false),
  lightBaseOf: vi.fn(() => ({ limits: "open", height: 40 })),
  tooltipAt: vi.fn(() => null),
  // A scene that reaches one unit from where the code looks.
  withinReach: vi.fn((_canvas, _from, next: Orbit) => ({
    ...next,
    pan: next.pan.map((moved) => Math.min(1, Math.max(-1, moved))),
  })),
  viewOffsetAt: vi.fn((_canvas, x: number, y: number) => [x, y, 0]),
}));
vi.mock("./color", async (importOriginal) => {
  const original = await importOriginal<typeof import("./color")>();
  const { Color } = await import("three");
  return { ...original, colorOf: (css: string) => new Color(css) };
});

const drawn = vi.mocked(drawScene);
const ending: AbortController[] = [];
let now = 0;

beforeEach(() => {
  drawn.mockReset();
  drawn.mockReturnValue(null);
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
  // A picture listens for the models that arrive until it ends.
  for (const controller of ending.splice(0)) {
    controller.abort();
  }
  vi.restoreAllMocks();
});

/** A part on the dock at the left, or in the truck four units to the right. */
const dockAndTruck = `return (
  <Visualizer.Scene navigation="orbit" camera={[6, 5, 8]} target={[0, 0, 0]}>
    <box position={[-9, 0, 0]} />
    {places.Dock.tokens.map((part) => (
      <box key={part.id} position={[0, 0, 0]} />
    ))}
    {places.Truck.tokens.map((part) => (
      <box key={part.id} position={[4, 0, 0]} move={{ duration: 1, ease: "linear" }} />
    ))}
  </Visualizer.Scene>
);`;

const holding = (held: Parameters<typeof placesOf>[0]): VisualizerState => ({
  places: placesOf(held),
  parameters: {},
});

/** One firing of `Load`, and the state it left. */
const loaded = (state: VisualizerState) => ({
  firings: [{ time: 1, transitions: ["Load"], state }],
  state,
});

/** A picture of `code`, drawn as the editor does: what a call leaves out stays. */
const mount = async (
  code: string,
  state: VisualizerState,
  loadingScreen = false,
) => {
  const canvas = document.createElement("canvas");
  // jsdom has no pointer capture.
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  const notify = vi.fn<(notices: readonly VisualizerNotice[]) => void>();
  const showTooltip = vi.fn<(tooltip: VisualizerTooltip | null) => void>();
  const showProgress = vi.fn<(progress: VisualizerProgress | null) => void>();
  const showChoice = vi.fn<(choice: VisualizerChoice | null) => void>();
  const showViewControls =
    vi.fn<(controls: VisualizerViewControls | null) => void>();
  const showLightControls =
    vi.fn<(controls: VisualizerLightControls | null) => void>();
  const redraw = vi.fn();
  const controller = new AbortController();
  ending.push(controller);
  const look = createReadableStore({
    sunlight: false,
    realisticMaterials: false,
    loadingScreen,
  });
  const lighting = createReadableStore(originalLight);
  const draw = mountAnimatedScene(
    {
      canvas,
      signal: controller.signal,
      redraw,
      notify,
      showTooltip,
      showProgress,
      showChoice,
      showViewControls,
      showLightControls,
    },
    look,
    lighting,
  );

  let frame: VisualizerFrame<AnimatedSceneProgram> = {
    compiled: await compileScene(code),
    size: { width: 400, height: 300, pixelRatio: 2 },
    state,
    time: 0,
    firings: [],
    animate: false,
    speed: 1,
  };
  draw(frame);

  return {
    canvas,
    notify,
    showTooltip,
    showProgress,
    showChoice,
    showViewControls,
    showLightControls,
    redraw,
    look,
    lighting,
    end: () => controller.abort(),
    /** Draws again `after` milliseconds. Whether the picture asked for one more. */
    draw: (
      after: number,
      changes: Partial<VisualizerFrame<AnimatedSceneProgram>> = {},
    ): boolean => {
      now += after;
      frame = { ...frame, animate: true, firings: [], ...changes };
      redraw.mockClear();
      draw(frame);
      return redraw.mock.calls.length > 0;
    },
  };
};

/** A pointer event. jsdom has mouse events only, which carry no pointer. */
const pointerEvent = (type: string, pointerId: number, x = 0, y = 0) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y }), {
    pointerId,
  });

/** Lets no request finish, until it is cancelled. */
const holdRequests = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("The load was cancelled.")),
        );
      }),
  );

/** Where each box last drawn is, along x. */
const drawnAlongX = () =>
  drawn.mock.lastCall?.[1].scene.nodes.map((node) => node.position[0]);

describe("the picture of an animated scene", () => {
  it("draws a saved Animated.Scene with its declared models", async () => {
    await mount(
      `return <Animated.Scene models={{ Crate: "/crate.glb" }}>
        <model name="Crate" position={[3, 0, 0]} />
      </Animated.Scene>;`,
      holding({}),
    );
    expect(drawnAlongX()).toEqual([3]);
    expect(drawn.mock.lastCall?.[1].models.get("Crate")).toBe("/crate.glb");
  });

  it("releases the canvas when the editor ends its picture", async () => {
    const { canvas, end } = await mount(dockAndTruck, holding({ Dock: [7n] }));
    end();
    expect(disposeScene).toHaveBeenCalledWith(canvas);
  });

  it("draws the state it is given, and asks for no other draw while nothing moves", async () => {
    const { canvas, redraw, showChoice } = await mount(
      dockAndTruck,
      holding({ Dock: [7n] }),
    );
    expect(showChoice).not.toHaveBeenCalled();

    expect(drawn).toHaveBeenCalledExactlyOnceWith(
      canvas,
      expect.objectContaining({ pixelRatio: 2 }),
    );
    expect(drawnAlongX()).toEqual([-9, 0]);
    // The view is fitted to the box that has no key, which stays.
    expect(
      drawn.mock.lastCall?.[1].fitTo?.map((node) => node.position[0]),
    ).toEqual([-9]);
    expect(redraw).not.toHaveBeenCalled();
  });

  it("looks through the camera the person picks, and goes on with the move under way", async () => {
    const { canvas, draw, redraw, showChoice } = await mount(
      `return (
        <Visualizer.Scene navigation="orbit" camera={[6, 5, 8]} target={[0, 0, 0]} cameras={{
          Overview: {},
          "Truck close up": { camera: [4, 1, 2], target: [4, 0, 0], projection: "orthographic", hide: { walls: true } },
        }}>
          <group layer="walls"><box position={[-9, 0, 0]} /></group>
          {places.Dock.tokens.map((part) => (
            <box key={part.id} position={[0, 0, 0]} />
          ))}
          {places.Truck.tokens.map((part) => (
            <box key={part.id} position={[4, 0, 0]} move={{ duration: 1, ease: "linear" }} />
          ))}
        </Visualizer.Scene>
      );`,
      holding({ Dock: [7n] }),
    );
    expect(showChoice).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        label: "Camera",
        options: ["Overview", "Truck close up"],
        selected: "Overview",
      }),
    );
    expect(drawn.mock.lastCall?.[1].scene.options).toMatchObject({
      camera: [6, 5, 8],
      projection: "perspective",
    });

    draw(1000, loaded(holding({ Truck: [7n] })));
    // A draw moves things on by a tenth of a second at most.
    const play = (seconds: number) => {
      for (let step = 0; step < seconds * 10; step += 1) {
        draw(100);
      }
    };
    play(0.5);
    expect(drawnAlongX()).toEqual([0, 2]);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    redraw.mockClear();
    showChoice.mock.lastCall?.[0]?.select("Truck close up");
    expect(redraw).toHaveBeenCalledOnce();

    draw(0);
    expect(drawn.mock.lastCall?.[1]).toMatchObject({
      scene: {
        options: {
          camera: [4, 1, 2],
          target: [4, 0, 0],
          projection: "orthographic",
        },
      },
      orbit: { yaw: 0, pitch: 0, zoom: 1 },
    });
    // The walls are left out of the picture and of the view it fits.
    const leaves = (nodes: readonly SceneNode[] = []): number[] =>
      nodes.flatMap((node) =>
        node.kind === "group" ? leaves(node.children) : [node.position[0]],
      );
    expect(leaves(drawn.mock.lastCall?.[1].scene.nodes)).toEqual([2]);
    expect(leaves(drawn.mock.lastCall?.[1].fitTo)).toEqual([]);
    expect(drawn.mock.lastCall?.[1].hidden).toEqual(new Set(["walls"]));
    expect(showChoice.mock.lastCall?.[0]?.selected).toBe("Truck close up");
    play(1);
    expect(leaves(drawn.mock.lastCall?.[1].scene.nodes)).toEqual([4]);
  });

  it("hides each element in a hidden layer, and only those, keyed or not, still loading its model", async () => {
    await mount(
      `return (
        <Visualizer.Scene models={{ Crate: "/crate.glb" }} cameras={{ Inside: { hide: { walls: true } } }}>
          <group layer="walls">
            <box position={[1, 0, 0]} />
            <box layer="doors" position={[2, 0, 0]} />
            {places.Dock.tokens.map((part) => (
              <box key={part.id} layer="doors" position={[3, 0, 0]} />
            ))}
            <model name="Crate" position={[4, 0, 0]} />
          </group>
        </Visualizer.Scene>
      );`,
      holding({ Dock: [7n] }),
    );
    const along = (nodes: readonly SceneNode[]): number[] =>
      nodes.flatMap((node) =>
        node.kind === "group" ? along(node.children) : [node.position[0]],
      );
    expect(along(drawn.mock.lastCall?.[1].scene.nodes ?? [])).toEqual([2, 3]);
    // Switching back shows it at once: it loads while hidden.
    expect(drawn.mock.lastCall?.[1].models.get("Crate")).toBe("/crate.glb");
  });

  it("offers the cameras the code names now, and keeps the one picked while it is there", async () => {
    const scene = (cameras: string) =>
      compileScene(
        `return <Visualizer.Scene cameras={{ ${cameras} }}><box /></Visualizer.Scene>;`,
      );
    const { draw, showChoice } = await mount(
      `return <Visualizer.Scene cameras={{ A: { camera: [1, 0, 0] }, B: { camera: [2, 0, 0] } }}><box /></Visualizer.Scene>;`,
      holding({}),
    );
    showChoice.mock.lastCall?.[0]?.select("B");
    draw(16);
    draw(16);
    // Said again only when it changed.
    expect(showChoice).toHaveBeenCalledTimes(2);

    draw(16, {
      animate: false,
      compiled: await scene(
        "C: { camera: [3, 0, 0] }, B: { camera: [2, 0, 0] }",
      ),
    });
    expect(showChoice.mock.lastCall?.[0]).toMatchObject({
      options: ["C", "B"],
      selected: "B",
    });
    draw(16, {
      animate: false,
      compiled: await scene(
        "C: { camera: [3, 0, 0] }, D: { camera: [4, 0, 0] }",
      ),
    });
    expect(showChoice.mock.lastCall?.[0]?.selected).toBe("C");
    expect(drawn.mock.lastCall?.[1].scene.options.camera).toEqual([3, 0, 0]);
    draw(16, {
      animate: false,
      compiled: await scene("D: { camera: [4, 0, 0] }"),
    });
    expect(showChoice).toHaveBeenLastCalledWith(null);
    expect(drawn.mock.lastCall?.[1].scene.options.camera).toEqual([4, 0, 0]);
  });

  it("looks through a scene's only camera without offering a choice", async () => {
    const { showChoice } = await mount(
      `return (
        <Visualizer.Scene camera={[6, 5, 8]} cameras={{ Side: { camera: [9, 0, 0], hide: { walls: true } } }}>
          <box layer="walls" />
          <box position={[1, 0, 0]} />
        </Visualizer.Scene>
      );`,
      holding({}),
    );
    expect(showChoice).not.toHaveBeenCalled();
    expect(drawn.mock.lastCall?.[1].scene.options.camera).toEqual([9, 0, 0]);
    expect(drawnAlongX()).toEqual([1]);
  });

  it("asks for a draw when the look changes, and keeps the camera", async () => {
    const { canvas, draw, redraw, look, end } = await mount(
      `return <Visualizer.Scene navigation="orbit"><box /></Visualizer.Scene>;`,
      holding({}),
    );
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    draw(16);
    const turned = drawn.mock.lastCall?.[1].orbit;
    expect(drawn.mock.lastCall?.[1].look).toEqual({
      sunlight: false,
      realisticMaterials: false,
      loadingScreen: false,
    });

    redraw.mockClear();
    look.set({
      sunlight: true,
      realisticMaterials: true,
      loadingScreen: false,
    });
    expect(redraw).toHaveBeenCalledOnce();
    draw(16);
    expect(drawn.mock.lastCall?.[1]).toMatchObject({
      look: { sunlight: true, realisticMaterials: true },
      orbit: turned,
    });

    end();
    redraw.mockClear();
    look.set({
      sunlight: false,
      realisticMaterials: true,
      loadingScreen: false,
    });
    expect(redraw).not.toHaveBeenCalled();
  });

  it("offers light controls only with realistic materials, and draws their light and haze only then", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { draw, look, lighting, showLightControls } = await mount(
        `return <Visualizer.Scene navigation="orbit"><box /></Visualizer.Scene>;`,
        holding({}),
      );
      const offered = () => showLightControls.mock.lastCall?.[0];
      const drawnWith = () => drawn.mock.lastCall?.[1];
      // Low fidelity, which Realistic materials off is, has no light to turn.
      expect(
        showLightControls.mock.calls.flat().every((offer) => offer === null),
      ).toBe(true);

      look.set({
        sunlight: true,
        realisticMaterials: true,
        loadingScreen: false,
      });
      draw(16);
      const controls = offered();
      expect(controls?.reset).toBeNull();
      expect(controls?.preset).toBe("Original");
      // Height counts from the look's 40°, which the renderer reported.
      expect(controls?.sliders.find(({ id }) => id === "height")).toMatchObject(
        { value: 0, min: -35, max: 45, text: "40° up" },
      );

      controls?.set("haze", 60);
      // Offered again before the next draw, so a second key press counts from 60.
      expect(offered()?.sliders.find(({ id }) => id === "haze")?.value).toBe(
        60,
      );
      offered()?.set("height", -20);
      draw(16);
      expect(drawnWith()).toMatchObject({
        light: { haze: 0.6, height: -20, preset: null },
        // A hall reflects light only once it stays.
        settledLight: originalLight,
      });
      expect(offered()?.preset).toBeNull();
      vi.advanceTimersByTime(300);
      draw(16);
      expect(drawnWith()?.settledLight).toMatchObject({ height: -20 });

      // Low fidelity: the light the person turned stays, but nothing draws it.
      look.set({
        sunlight: true,
        realisticMaterials: false,
        loadingScreen: false,
      });
      draw(16);
      expect(offered()).toBeNull();

      look.set({
        sunlight: true,
        realisticMaterials: true,
        loadingScreen: false,
      });
      draw(16);
      offered()?.reset?.();
      expect(lighting.get()).toBe(originalLight);
      draw(16);
      expect(offered()?.reset).toBeNull();
      expect(drawnWith()).toMatchObject({ light: originalLight });
    } finally {
      vi.useRealTimers();
    }
  });

  it("listens to no look when its canvas is gone before it is mounted", () => {
    const look = createReadableStore({
      sunlight: false,
      realisticMaterials: false,
      loadingScreen: false,
    });
    const redraw = vi.fn();
    mountAnimatedScene(
      {
        canvas: document.createElement("canvas"),
        signal: AbortSignal.abort(),
        redraw,
        notify: vi.fn(),
        showTooltip: vi.fn(),
        showProgress: vi.fn(),
        showChoice: vi.fn(),
        showViewControls: vi.fn(),
        showLightControls: vi.fn(),
      },
      look,
      createReadableStore(originalLight),
    );
    look.set({
      sunlight: true,
      realisticMaterials: false,
      loadingScreen: false,
    });
    expect(redraw).not.toHaveBeenCalled();
  });

  it("moves a keyed element over the draws after a firing, by the seconds of the run that pass", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));

    // `Load` moves the part to the truck, in a run played at twice its pace.
    const firing = { ...loaded(holding({ Truck: [7n] })), speed: 2 };
    expect(draw(1000, firing)).toBe(true);
    expect(drawnAlongX()).toEqual([-9, 0]);
    // 50 ms later, a tenth of a second of the run has passed.
    expect(draw(50)).toBe(true);
    expect(drawnAlongX()?.[1]).toBeCloseTo(0.4);
    // Even a long foreground frame counts all the time that passed.
    expect(draw(4000)).toBe(false);
    expect(drawnAlongX()).toEqual([-9, 4]);
  });

  it.each([0.5, 1, 2])(
    "keeps up with playback at 5 FPS and speed %s",
    async (speed) => {
      const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));
      draw(16, { ...loaded(holding({ Truck: [7n] })), speed });

      const duration = 1000 / speed;
      let elapsed = 0;
      while (elapsed < duration) {
        const step = Math.min(200, duration - elapsed);
        elapsed += step;
        draw(step);
        expect(drawnAlongX()?.[1]).toBeCloseTo((4 * elapsed) / duration);
      }
      // Repeated fractional steps can leave a floating-point remainder.
      expect(draw(1)).toBe(false);
      expect(drawnAlongX()).toEqual([-9, 4]);
    },
  );

  it.each([false, true])(
    "excludes time in a background tab, with a hidden draw: %s",
    async (drawWhileHidden) => {
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));
      draw(16, loaded(holding({ Truck: [7n] })));
      draw(200);
      expect(drawnAlongX()?.[1]).toBeCloseTo(0.8);

      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      if (drawWhileHidden) {
        draw(4000);
        expect(drawnAlongX()?.[1]).toBeCloseTo(0.8);
      } else {
        now += 4000;
      }
      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));

      expect(draw(200)).toBe(true);
      expect(drawnAlongX()?.[1]).toBeCloseTo(1.6);
      expect(draw(600)).toBe(false);
      expect(drawnAlongX()).toEqual([-9, 4]);
    },
  );

  it("does not replay a round trip completed between draws", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));
    const away = holding({ Truck: [7n] });
    const back = holding({ Dock: [7n] });

    draw(16, {
      firings: [
        { time: 1, transitions: ["Load"], state: away },
        { time: 2, transitions: ["Ship"], state: back },
      ],
      state: back,
    });
    draw(100);

    expect(drawnAlongX()).toEqual([-9, 0]);
  });

  it("changes speed during a move without starting it again", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));
    draw(16, loaded(holding({ Truck: [7n] })));
    draw(100);
    draw(100, { speed: 2 });
    expect(drawnAlongX()?.[1]).toBeCloseTo(1.2);
  });

  it("shows the state at once when the editor says so, and ends the moves", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));
    draw(16, loaded(holding({ Truck: [7n] })));

    expect(draw(16, { animate: false })).toBe(false);

    expect(drawnAlongX()).toEqual([-9, 4]);
  });

  it("takes in a state that no firing led to without a move", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));

    expect(draw(16, { state: holding({ Truck: [7n] }) })).toBe(false);

    expect(drawnAlongX()).toEqual([-9, 4]);
  });

  it("reads the state again for another size", async () => {
    const { draw } = await mount(
      `return (
        <Visualizer.Scene>
          <box key="floor" size={[width / 100, 1, height / 100]} />
        </Visualizer.Scene>
      );`,
      holding({}),
    );

    draw(16, { size: { width: 800, height: 600, pixelRatio: 1 } });

    expect(drawn.mock.lastCall?.[1].scene.nodes).toEqual([
      expect.objectContaining({ size: [8, 1, 6] }),
    ]);
  });

  it("animates only the firing when a resize and a firing share a draw", async () => {
    const { draw } = await mount(
      `return (
        <Visualizer.Scene>
          {width < 600 && <box key="narrow" position={[2, 0, 0]} exit={{ position: [-1, 0, 0] }} />}
          {width >= 600 && <box key="wide" position={[8, 0, 0]} enter={{ position: [-2, 0, 0] }} />}
          {places.Truck.count > 0 && <box key="part" position={[4, 0, 0]} enter={{ position: [0, 0, 0], duration: 1, ease: "linear" }} />}
        </Visualizer.Scene>
      );`,
      holding({ Dock: [7n] }),
    );

    draw(16, {
      ...loaded(holding({ Truck: [7n] })),
      size: { width: 800, height: 300, pixelRatio: 2 },
    });
    expect(drawnAlongX()).toEqual([8, 0]);
    draw(100);
    expect(drawnAlongX()).toEqual([8, 0.4]);
  });

  it("keeps the state before and says why when one cannot be drawn", async () => {
    const { draw, notify } = await mount(
      `return (
        <Visualizer.Scene>
          {places.Dock.tokens.map((part) => (
            <sphere key={part.id} position={[part.weight, 0, 0]} radius={1 / (part.weight - 3)} />
          ))}
        </Visualizer.Scene>
      );`,
      holding({ Dock: [5n] }),
    );
    expect(notify).not.toHaveBeenCalled();

    // A part that weighs three has a radius that is no number.
    draw(16, loaded(holding({ Dock: [5n, 3n] })));
    draw(16);

    expect(drawnAlongX()).toEqual([5]);
    // Told once, for as long as it stays the same.
    expect(notify.mock.calls).toEqual([
      [[{ message: "`radius` of `<sphere>` takes a number." }]],
    ]);

    draw(16, loaded(holding({ Dock: [5n, 4n] })));
    expect(notify).toHaveBeenLastCalledWith([]);
  });

  it("settles the incoming state when a departing element has an invalid exit pose", async () => {
    const { draw, notify } = await mount(
      `return (
        <Visualizer.Scene>
          {places.Dock.tokens.map((part) => (
            <sphere key={part.id} position={[part.weight, 0, 0]} exit={{ radius: 1 / (part.weight - 3) }} />
          ))}
        </Visualizer.Scene>
      );`,
      holding({ Dock: [5n, 3n] }),
    );
    expect(notify).not.toHaveBeenCalled();

    // A resize reads the incoming scene again in the same draw.
    const moving = draw(16, {
      ...loaded(holding({ Dock: [4n] })),
      size: { width: 800, height: 600, pixelRatio: 1 },
    });
    expect(moving).toBe(false);
    expect(drawnAlongX()).toEqual([4]);
    expect(notify).toHaveBeenCalledExactlyOnceWith([
      { message: "`radius` of `<sphere>` takes a number." },
    ]);

    draw(16, loaded(holding({})));
    expect(notify).toHaveBeenLastCalledWith([]);
  });

  it("says which key is on more than one element", async () => {
    const { notify } = await mount(
      `return (
        <Visualizer.Scene>
          <box key="a" />
          <box key="a" position={[2, 0, 0]} />
        </Visualizer.Scene>
      );`,
      holding({}),
    );

    expect(notify).toHaveBeenCalledWith([
      {
        message:
          "The key a is on more than one element. A key names one thing in the whole scene, so only the first element moves.",
      },
    ]);
  });

  it("says what the scene asks for and is not drawn", async () => {
    const { draw, notify } = await mount(dockAndTruck, holding({ Dock: [7n] }));
    expect(notify).not.toHaveBeenCalled();

    drawn.mockReturnValue("This scene draws too many copies of its models.");
    draw(16);
    draw(16);

    expect(notify).toHaveBeenCalledExactlyOnceWith([
      { message: "This scene draws too many copies of its models." },
    ]);
  });

  it("names an undeclared model once while it is on screen", async () => {
    const { notify, draw } = await mount(
      `return (
        <Visualizer.Scene>
          <group>{places.Dock.tokens.map(() => <model name="Trcuk" />)}</group>
        </Visualizer.Scene>
      );`,
      holding({ Dock: [1n, 2n] }),
    );

    expect(notify).toHaveBeenCalledWith([
      { message: expect.stringContaining("Trcuk") as string },
    ]);
    draw(16, { state: holding({}), animate: false });
    expect(notify).toHaveBeenLastCalledWith([]);
  });

  it("keeps drawing other models when a URL cannot resolve on this page", async () => {
    // A single slash after https: denotes a path against the compiler's
    // HTTPS base, but the browser needs a valid host on an HTTP page.
    const { notify } = await mount(
      `return (
        <Visualizer.Scene models={{ Crate: "https:/[broken/model.glb", Truck: "https://truck.example/truck.glb" }}>
          <model name="Crate" />
          <model name="Truck" />
        </Visualizer.Scene>
      );`,
      holding({}),
    );

    const notices = notify.mock.lastCall?.[0];
    expect(notices?.[0]?.action?.label).toBe("Load models from truck.example");
    expect(notices?.[1]?.message).toContain("Model Crate did not load");
  });

  it("requests a model on this site only while the scene shows it, including inside groups", async () => {
    holdRequests();
    const { draw } = await mount(
      `return (
        <Visualizer.Scene models={{ Crate: "/held-crate.glb", Spare: "/held-spare.glb" }}>
          <group><model name={places.Dock.count ? "Spare" : "Crate"} /></group>
        </Visualizer.Scene>
      );`,
      holding({}),
    );

    expect(drawn.mock.lastCall?.[1].models).toEqual(
      new Map([["Crate", "/held-crate.glb"]]),
    );
    expect(modelStore.getStates().has("/held-spare.glb")).toBe(false);
    draw(16, { state: holding({ Dock: [7n] }), animate: false });
    expect(modelStore.getStates().has("/held-spare.glb")).toBe(true);
  });

  it.each([
    ["One", [7n]],
    ["Zero", []],
  ])(
    "asks other sites for the same models when a token chooses %s",
    async (chosen, Truck) => {
      const request = holdRequests();
      const one = `one-${chosen.toLowerCase()}.example`;
      const two = `two-${chosen.toLowerCase()}.example`;
      const { notify, draw } = await mount(
        `return (
          <Visualizer.Scene models={{ One: "https://${one}/one.glb", Zero: "https://${two}/zero.glb" }}>
            {places.Dock.count > 0 && <model name={places.Truck.count > 0 ? "One" : "Zero"} />}
          </Visualizer.Scene>
        );`,
        holding({ Truck }),
      );

      // Nothing is on screen, and the person is asked for both sites at once.
      const actions = notify.mock.lastCall?.[0].map(({ action }) => action);
      expect(actions?.map((action) => action?.label)).toEqual([
        `Load models from ${one}`,
        `Load models from ${two}`,
      ]);
      expect(request).not.toHaveBeenCalled();
      for (const action of actions ?? []) {
        action?.run();
      }
      const requested = () => request.mock.calls.map(([url]) => url);
      const both = [`https://${one}/one.glb`, `https://${two}/zero.glb`];
      expect(requested()).toEqual(both);

      for (const held of [{ Dock: [7n] }, {}, { Dock: [7n] }]) {
        draw(16, {
          state: holding({ ...held, Truck }),
          animate: false,
        });
      }
      expect(requested()).toEqual(both);
    },
  );

  it("keeps loading a model that leaves the scene, until the code changes", async () => {
    holdRequests();
    const { draw } = await mount(
      `return (
        <Visualizer.Scene models={{ Crate: "/crate.glb" }}>
          {places.Dock.count > 0 && <model name="Crate" />}
        </Visualizer.Scene>
      );`,
      holding({ Dock: [7n] }),
    );
    const status = () => modelStore.getStates().get("/crate.glb")?.status;

    draw(16, { state: holding({}), animate: false });
    expect(drawn.mock.lastCall?.[1].models.size).toBe(0);
    expect(status()).toBe("loading");

    draw(16, {
      compiled: await compileScene("return <Visualizer.Scene />;"),
      animate: false,
    });
    expect(status()).toBeUndefined();
  });

  describe("while its models load", () => {
    const statuses = new Map<string, ModelState>();
    const arrive = (url: string) =>
      statuses.set(url, {
        status: "ready",
        bytes: 1,
        model: { primitives: [], vertexCount: 0, box: new Box3() },
      });
    beforeEach(() => {
      statuses.clear();
      vi.spyOn(modelStore, "getStates").mockReturnValue(statuses);
      vi.spyOn(modelStore, "subscribe").mockReturnValue((urls) => {
        for (const url of urls) {
          if (!statuses.has(url)) {
            statuses.set(url, { status: "loading" });
          }
        }
      });
    });
    afterEach(() => vi.useRealTimers());

    const twoModels = `return (
      <Visualizer.Scene models={{ Tank: "/tank.glb", Truck: "/truck.glb" }}>
        <model name="Tank" />
        <model name="Tank" position={[4, 0, 0]} />
        {places.Truck.count > 0 && <model name="Truck" />}
      </Visualizer.Scene>
    );`;
    const shown = (url: string) =>
      drawn.mock.lastCall?.[1].arriving?.get(url) ?? 1;

    it("counts each file once, and stops when all arrived or failed", async () => {
      const { draw, showProgress } = await mount(
        twoModels,
        holding({ Truck: [7n] }),
      );
      const progress = { label: "Loading models", total: 2, cover: false };
      expect(showProgress).toHaveBeenLastCalledWith({ ...progress, done: 0 });
      statuses.set("/truck.glb", { status: "failed", message: "Gone." });
      draw(16);
      expect(showProgress).toHaveBeenLastCalledWith({ ...progress, done: 1 });
      arrive("/tank.glb");
      draw(16);
      expect(showProgress).toHaveBeenLastCalledWith(null);
    });

    it("waits for no file that needs the person's word, and covers the scene once it loads", async () => {
      statuses.set("/tank.glb", { status: "blocked", host: "models.example" });
      const { draw, showProgress } = await mount(twoModels, holding({}), true);
      expect(showProgress).toHaveBeenLastCalledWith(null);
      // The person allows the host: the scene opens now.
      statuses.set("/tank.glb", { status: "loading" });
      draw(16);
      expect(showProgress.mock.lastCall?.[0]?.cover).toBe(true);
    });

    it("fades a model in when it arrives, and one that was there not at all", async () => {
      arrive("/truck.glb");
      const { draw } = await mount(twoModels, holding({ Truck: [7n] }));
      draw(16);
      arrive("/tank.glb");
      expect(draw(16)).toBe(true);
      expect(shown("/tank.glb")).toBe(0);
      expect(shown("/truck.glb")).toBe(1);
      expect(draw(50)).toBe(true);
      expect(shown("/tank.glb")).toBeCloseTo(0.2);
      draw(100);
      expect(draw(100)).toBe(false);
      expect(shown("/tank.glb")).toBe(1);
    });

    it("shows a model at once for a person who wants no motion", async () => {
      const { draw } = await mount(twoModels, holding({}));
      arrive("/tank.glb");
      expect(draw(16, { animate: false })).toBe(false);
      expect(shown("/tank.glb")).toBe(1);
    });

    it("covers the scene as it opens, and not for a model that comes later", async () => {
      const { draw, showProgress } = await mount(twoModels, holding({}), true);
      expect(showProgress.mock.lastCall?.[0]?.cover).toBe(true);
      arrive("/tank.glb");
      // The screen lifts from a scene that is all there.
      expect(draw(16)).toBe(false);
      expect(showProgress).toHaveBeenLastCalledWith(null);

      draw(16, loaded(holding({ Truck: [7n] })));
      expect(showProgress).toHaveBeenLastCalledWith({
        label: "Loading models",
        done: 1,
        total: 2,
        cover: false,
      });
    });

    it("lifts the screen after ten seconds from a file that does not come", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { draw, redraw, showProgress } = await mount(
        twoModels,
        holding({}),
        true,
      );
      vi.advanceTimersByTime(9_999);
      expect(redraw).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(redraw).toHaveBeenCalledOnce();
      draw(16);
      expect(showProgress.mock.lastCall?.[0]?.cover).toBe(false);
    });

    it("gives a file allowed later ten seconds of its own", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      statuses.set("/truck.glb", { status: "blocked", host: "models.example" });
      const { draw, redraw, showProgress } = await mount(
        twoModels,
        holding({ Truck: [7n] }),
        true,
      );
      arrive("/tank.glb");
      draw(16);
      statuses.set("/truck.glb", { status: "loading" });
      draw(16);
      expect(showProgress.mock.lastCall?.[0]?.cover).toBe(true);
      redraw.mockClear();
      vi.advanceTimersByTime(10_000);
      expect(redraw).toHaveBeenCalledOnce();
      draw(16);
      expect(showProgress.mock.lastCall?.[0]?.cover).toBe(false);
    });
  });

  it("turns the view with a drag and the wheel, and goes back on a double click", async () => {
    const { draw, canvas, redraw } = await mount(
      dockAndTruck,
      holding({ Dock: [7n] }),
    );
    const orbit = () => drawn.mock.lastCall?.[1].orbit;
    expect(canvas.style.cursor).toBe("grab");

    canvas.dispatchEvent(pointerEvent("pointerdown", 1, 10, 10));
    expect(canvas.style.cursor).toBe("grabbing");
    // Another pointer turns nothing.
    canvas.dispatchEvent(pointerEvent("pointermove", 2, 900, 900));
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 110, 10));
    expect(redraw).toHaveBeenCalledTimes(1);
    canvas.dispatchEvent(pointerEvent("lostpointercapture", 1));
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 500, 10));
    draw(16);
    expect(orbit()?.yaw).toBeCloseTo(0.8);
    expect(canvas.style.cursor).toBe("grab");

    const wheel = new WheelEvent("wheel", { deltaY: -32, cancelable: true });
    canvas.dispatchEvent(wheel);
    expect(redraw).toHaveBeenCalledTimes(1);
    draw(16);
    expect(wheel.defaultPrevented).toBe(true);
    expect(orbit()?.zoom).toBeGreaterThan(1);

    canvas.dispatchEvent(new MouseEvent("dblclick"));
    draw(16);
    expect(orbit()).toEqual(homeOrbit);
  });

  describe("moving the view", () => {
    const orbit = () => drawn.mock.lastCall?.[1].orbit;
    /** The dock and truck on a canvas of 100 by 100, away from the window's corner. */
    const mountSquare = async () => {
      const mounted = await mount(dockAndTruck, holding({ Dock: [7n] }));
      vi.spyOn(mounted.canvas, "getBoundingClientRect").mockReturnValue(
        DOMRect.fromRect({ x: 200, y: 300, width: 100, height: 100 }),
      );
      return mounted;
    };

    it.each([
      ["the right button", { button: 2 }],
      ["Shift held", { shiftKey: true }],
    ])("moves it with a drag with %s, and does not turn it", async (_, how) => {
      const { canvas, draw } = await mountSquare();
      canvas.dispatchEvent(
        Object.assign(
          new MouseEvent("pointerdown", { clientX: 10, clientY: 10, ...how }),
          { pointerId: 1 },
        ),
      );
      canvas.dispatchEvent(pointerEvent("pointermove", 1, 60, 30));
      canvas.dispatchEvent(pointerEvent("lostpointercapture", 1));
      draw(16);
      expect(orbit()).toMatchObject({ yaw: 0, pitch: 0, zoom: 1 });
      expect(orbit()?.pan[0]).toBeCloseTo(-0.5);
      expect(orbit()?.pan[1]).toBeCloseTo(-0.2);
      const menu = new MouseEvent("contextmenu", { cancelable: true });
      canvas.dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(true);
    });

    it("moves and zooms it with two fingers, and turns it with the one that stays", async () => {
      const { canvas, draw } = await mountSquare();
      const touch = (type: string, id: number, x: number, y: number) =>
        canvas.dispatchEvent(
          Object.assign(pointerEvent(type, id, x, y), { pointerType: "touch" }),
        );
      touch("pointerdown", 1, 40, 50);
      touch("pointerdown", 2, 60, 50);
      // A third finger does nothing.
      touch("pointerdown", 3, 0, 0);
      touch("pointermove", 3, 90, 90);
      touch("pointermove", 1, 30, 50);
      touch("pointermove", 2, 70, 50);
      draw(16);
      expect(orbit()?.zoom).toBeCloseTo(2);
      expect(orbit()?.yaw).toBe(0);

      touch("lostpointercapture", 2, 70, 50);
      expect(canvas.style.cursor).toBe("grabbing");
      touch("pointermove", 1, 130, 50);
      draw(16);
      expect(orbit()?.yaw).toBeCloseTo(0.8);
      expect(orbit()?.zoom).toBeCloseTo(2);
    });

    it("follows the middle of two fingers, and zooms about it", async () => {
      const { canvas, draw } = await mountSquare();
      const touch = (type: string, id: number, x: number, y: number) =>
        canvas.dispatchEvent(
          Object.assign(pointerEvent(type, id, x, y), { pointerType: "touch" }),
        );
      touch("pointerdown", 1, 240, 350);
      touch("pointerdown", 2, 260, 350);
      // Straight down: the middle goes from 0.5 to 0.55, and they part a little.
      touch("pointermove", 1, 240, 360);
      const apart = Math.hypot(20, 10) / 20;
      draw(16);
      expect(orbit()?.zoom).toBeCloseTo(apart);
      expect(orbit()?.pan[0]).toBeCloseTo(0.5 * (1 - 1 / apart));
      expect(orbit()?.pan[1]).toBeCloseTo(-0.05 + 0.55 * (1 - 1 / apart));
    });

    it("stops at the edge of the scene, and comes back from there at once", async () => {
      const { canvas, draw } = await mountSquare();
      canvas.dispatchEvent(
        Object.assign(new MouseEvent("pointerdown", { button: 2 }), {
          pointerId: 1,
        }),
      );
      canvas.dispatchEvent(pointerEvent("pointermove", 1, 500, 0));
      draw(16);
      expect(orbit()?.pan[0]).toBe(-1);
      canvas.dispatchEvent(pointerEvent("pointermove", 1, 480, 0));
      draw(16);
      expect(orbit()?.pan[0]).toBeCloseTo(-0.8);
    });

    it("lets no finger join the drag of a mouse", async () => {
      const { canvas, draw } = await mountSquare();
      canvas.dispatchEvent(
        Object.assign(new MouseEvent("pointerdown", { button: 2 }), {
          pointerId: 1,
        }),
      );
      canvas.dispatchEvent(
        Object.assign(pointerEvent("pointerdown", 2, 50, 50), {
          pointerType: "touch",
        }),
      );
      canvas.dispatchEvent(pointerEvent("pointermove", 1, 50, 0));
      draw(16);
      expect(orbit()).toMatchObject({ yaw: 0, zoom: 1 });
      expect(orbit()?.pan[0]).toBeCloseTo(-0.5);
    });

    it("moves it with Shift and the arrow keys", async () => {
      const { canvas, draw } = await mountSquare();
      canvas.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true }),
      );
      draw(16);
      expect(orbit()?.yaw).toBe(0);
      expect(orbit()?.pan[0]).toBeCloseTo(0.4);
    });

    it("offers buttons that zoom, and one that resets once the view has moved", async () => {
      const { draw, showViewControls } = await mountSquare();
      const controls = () => showViewControls.mock.lastCall?.[0];
      expect(controls()?.reset).toBeNull();
      controls()?.zoomIn();
      draw(16);
      expect(orbit()?.zoom).toBeGreaterThan(1);
      controls()?.zoomOut();
      controls()?.zoomOut();
      draw(16);
      expect(orbit()?.zoom).toBeLessThan(1);
      controls()?.reset?.();
      draw(16);
      expect(orbit()).toEqual(homeOrbit);
      expect(controls()?.reset).toBeNull();
      // Said when it changes, and not with every draw.
      expect(showViewControls).toHaveBeenCalledTimes(3);
    });

    it("offers its menu and buttons again when the scene turns dark", async () => {
      const { draw, showChoice, showViewControls } = await mount(
        `return <Visualizer.Scene navigation="orbit" cameras={{ A: {}, B: {} }}><box /></Visualizer.Scene>;`,
        holding({}),
      );
      expect(showChoice.mock.lastCall?.[0]?.dark).toBe(false);
      expect(showViewControls.mock.lastCall?.[0]?.dark).toBe(false);
      // The draw is what finds out, and the offers of the same draw say so.
      drawn.mockImplementationOnce(() => {
        vi.mocked(isDarkScene).mockReturnValueOnce(true);
        return null;
      });
      draw(16);
      expect(showChoice.mock.lastCall?.[0]?.dark).toBe(true);
      expect(showViewControls.mock.lastCall?.[0]?.dark).toBe(true);
    });

    it("moves with a plain drag, and turns with Shift, once the button says so", async () => {
      const { canvas, draw, showViewControls } = await mountSquare();
      const drag = (shiftKey: boolean) => {
        canvas.dispatchEvent(
          Object.assign(new MouseEvent("pointerdown", { shiftKey }), {
            pointerId: 1,
          }),
        );
        canvas.dispatchEvent(pointerEvent("pointermove", 1, 50, 0));
        canvas.dispatchEvent(pointerEvent("lostpointercapture", 1));
        draw(16);
      };
      showViewControls.mock.lastCall?.[0]?.setDragMoves(true);
      draw(16);
      expect(showViewControls.mock.lastCall?.[0]?.dragMoves).toBe(true);
      expect(canvas.style.cursor).toBe("move");
      drag(false);
      expect(orbit()?.pan[0]).toBeCloseTo(-0.5);
      expect(orbit()?.yaw).toBe(0);
      drag(true);
      expect(orbit()?.pan[0]).toBeCloseTo(-0.5);
      expect(orbit()?.yaw).toBeCloseTo(0.4);
    });

    it("offers no buttons for a scene that does not move", async () => {
      const { showViewControls } = await mount(
        `return <Visualizer.Scene><box /></Visualizer.Scene>;`,
        holding({}),
      );
      expect(showViewControls).not.toHaveBeenCalled();
    });
  });

  it("offers orbit keys only while navigation is enabled", async () => {
    const { canvas, draw, redraw } = await mount(
      `return places.Dock.count > 0 ? <Visualizer.Scene navigation="orbit" /> : <Visualizer.Scene />;`,
      holding({ Dock: [7n] }),
    );
    const press = (key: string, ctrlKey = false) =>
      canvas.dispatchEvent(
        new KeyboardEvent("keydown", { key, ctrlKey, cancelable: true }),
      );
    const orbit = () => drawn.mock.lastCall?.[1].orbit;
    expect(canvas.tabIndex).toBe(0);
    expect(canvas.getAttribute("aria-label")).toContain("Home");
    expect(press("Tab")).toBe(true);
    expect(press("+", true)).toBe(true);
    expect(redraw).not.toHaveBeenCalled();
    expect(press("ArrowRight")).toBe(false);
    press("ArrowUp");
    press("+");
    expect(redraw).toHaveBeenCalledTimes(3);
    draw(16);
    expect(orbit()?.yaw).toBeGreaterThan(0);
    expect(orbit()?.pitch).toBeLessThan(0);
    expect(orbit()?.zoom).toBeGreaterThan(1);
    press("Home");
    draw(16);
    expect(orbit()).toEqual(homeOrbit);
    draw(16, loaded(holding({})));
    expect(canvas.hasAttribute("tabindex")).toBe(false);
    expect(canvas.hasAttribute("aria-label")).toBe(false);
    expect(press("ArrowLeft")).toBe(true);
    expect(redraw).not.toHaveBeenCalled();
  });

  it("resets the view and releases a drag when orbit is disabled", async () => {
    const { canvas, draw, redraw } = await mount(
      `return places.Dock.count > 0
        ? <Visualizer.Scene navigation="orbit" />
        : <Visualizer.Scene />;`,
      holding({ Dock: [7n] }),
    );
    const release = vi.spyOn(canvas, "releasePointerCapture");
    canvas.dispatchEvent(pointerEvent("pointerdown", 1));
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 100, 50));
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -32 }));

    draw(16, loaded(holding({})));
    expect(drawn.mock.lastCall?.[1].orbit).toEqual(homeOrbit);
    expect(release).toHaveBeenCalledWith(1);
    expect(canvas.style.cursor).toBe("");
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 200, 50));
    expect(redraw).not.toHaveBeenCalled();
  });

  it("leaves the pointer alone in a scene that does not turn", async () => {
    const { canvas, redraw } = await mount(
      `return <Visualizer.Scene><box key="a" /></Visualizer.Scene>;`,
      holding({}),
    );

    const wheel = new WheelEvent("wheel", { deltaY: -32, cancelable: true });
    canvas.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(false);
    expect(canvas.style.cursor).toBe("");
    expect(redraw).not.toHaveBeenCalled();
  });

  it("says what the pointer rests on, again with each draw, and nothing during a drag", async () => {
    const { canvas, draw, showTooltip, redraw } = await mount(
      `return <Visualizer.Scene navigation="orbit">
        <box tooltip={places.Dock.count + " waiting"} />
      </Visualizer.Scene>;`,
      holding({ Dock: [7n] }),
    );
    const place = vi
      .spyOn(canvas, "getBoundingClientRect")
      .mockReturnValue(
        DOMRect.fromRect({ x: 100, y: 50, width: 400, height: 200 }),
      );
    // The box fills the right half of the picture.
    vi.mocked(tooltipAt).mockImplementation((_canvas, x) => {
      const [node] = drawn.mock.lastCall?.[1].scene.nodes ?? [];
      return x > 0.5 && node?.kind === "box" && node.tooltip
        ? {
            text: node.tooltip.text,
            around: { left: 0.5, top: 0, right: 1, bottom: 0.75 },
          }
        : null;
    });
    const shown = () => showTooltip.mock.lastCall?.[0];

    canvas.dispatchEvent(pointerEvent("pointermove", 1, 400, 100));
    const around = { left: 200, top: 0, right: 400, bottom: 150 };
    expect(shown()).toEqual({ text: "1 waiting", x: 300, y: 50, around });
    // Hovering costs no draw.
    expect(redraw).not.toHaveBeenCalled();

    // A firing, and a scrub.
    draw(16, loaded(holding({ Dock: [7n, 8n] })));
    expect(shown()?.text).toBe("2 waiting");
    draw(16, { animate: false, state: holding({}) });
    expect(shown()?.text).toBe("0 waiting");

    canvas.dispatchEvent(pointerEvent("pointerdown", 1, 400, 100));
    expect(shown()).toBeNull();
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 420, 100));
    draw(16);
    expect(shown()).toBeNull();
    canvas.dispatchEvent(pointerEvent("lostpointercapture", 1, 420, 100));
    expect(shown()).toEqual({ text: "0 waiting", x: 320, y: 50, around });

    canvas.dispatchEvent(pointerEvent("pointermove", 1, 200, 100));
    expect(shown()).toBeNull();
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 400, 100));
    canvas.dispatchEvent(pointerEvent("pointerleave", 1));
    draw(16);
    expect(shown()).toBeNull();

    // The canvas shrinks from under a pointer that rests.
    canvas.dispatchEvent(pointerEvent("pointermove", 1, 400, 100));
    expect(shown()?.text).toBe("0 waiting");
    place.mockReturnValue(
      DOMRect.fromRect({ x: 100, y: 50, width: 200, height: 200 }),
    );
    draw(16);
    expect(shown()).toBeNull();
    canvas.dispatchEvent(pointerEvent("pointerleave", 1));

    // A finger does not hover.
    const touch = pointerEvent("pointermove", 2, 250, 100);
    Object.defineProperty(touch, "pointerType", { value: "touch" });
    canvas.dispatchEvent(touch);
    expect(shown()).toBeNull();
  });

  it("asks for nothing once it ended: not for the pointer, visibility, or a model", async () => {
    const { canvas, redraw, end, draw } = await mount(
      dockAndTruck,
      holding({ Dock: [7n] }),
    );

    draw(16, loaded(holding({ Truck: [7n] })));
    redraw.mockClear();
    end();
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -32 }));
    document.dispatchEvent(new Event("visibilitychange"));
    const other = new AbortController();
    ending.push(other);
    const requestModels = modelStore.subscribe(vi.fn(), other.signal);
    requestModels(["https://models.example/another.glb"]);

    expect(redraw).not.toHaveBeenCalled();
  });
});
