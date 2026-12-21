/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compileScene, placesOf } from "./animated-scene.test-helpers";
import { mountAnimatedScene } from "./picture";
import { disposeScene, drawScene } from "./renderer";

import type {
  VisualizerPicture,
  VisualizerSurface,
  VisualizerUpdate,
} from "../../plugin-visualizer";

// Colours are read through a canvas, which is not here.
vi.mock(
  "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer",
  async () => {
    const { Color } = await import("three");
    return {
      colorOf: (css: string) => new Color(css),
    };
  },
);

// The renderer needs WebGL, which is not here either, and is not what a
// picture is: it decides what to draw, and when.
vi.mock("./renderer", () => ({ drawScene: vi.fn(), disposeScene: vi.fn() }));
const drawn = vi.mocked(drawScene);

/** The animation frames asked for and not yet run. */
const frames: FrameRequestCallback[] = [];

/** Runs the frame that waits, `now` milliseconds in. Whether one waited. */
const frameAt = (now: number): boolean => {
  const frame = frames.shift();
  frame?.(now);
  return frame !== undefined;
};

beforeEach(() => {
  frames.length = 0;
  drawn.mockReset();
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
    frames.push(frame),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames.length = 0;
  });
});

/** The pictures a test mounted, which the editor would let go with their canvas. */
const mounted: VisualizerPicture<never>[] = [];

afterEach(() => {
  // A picture listens for the models that arrive until it is let go.
  for (const picture of mounted.splice(0)) {
    picture.dispose();
  }
  vi.unstubAllGlobals();
});

/** A part on the dock at the left, or in the truck four units to the right. */
const dockAndTruck = `return (
  <Animated.Scene navigation="orbit" camera={[6, 5, 8]} target={[0, 0, 0]}>
    <box position={[-9, 0, 0]} />
    {places.Dock.tokens.map((part) => (
      <box key={part.id} position={[0, 0, 0]} />
    ))}
    {places.Truck.tokens.map((part) => (
      <box key={part.id} position={[4, 0, 0]} move={{ duration: 1, ease: "linear" }} />
    ))}
  </Animated.Scene>
);`;

const updateOf = (
  held: Parameters<typeof placesOf>[0],
  rest: Partial<VisualizerUpdate> = {},
): VisualizerUpdate => ({
  cause: "playback",
  settle: false,
  event: { index: 1, time: 1, transitions: ["Load"] },
  time: 1,
  speed: 1,
  places: placesOf(held),
  parameters: {},
  ...rest,
});

/** A picture of `code` on a canvas of its own. */
const mount = async (code: string) => {
  const canvas = document.createElement("canvas");
  // jsdom has no pointer capture.
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = vi.fn(() => true);
  canvas.releasePointerCapture = vi.fn();
  const notify = vi.fn<VisualizerSurface["notify"]>();
  const picture = mountAnimatedScene({
    canvas,
    size: { width: 400, height: 300, pixelRatio: 2 },
    notify,
  });
  mounted.push(picture);
  picture.load(await compileScene(code));
  return { picture, canvas, notify };
};

/** A pointer event. jsdom has mouse events only, which carry no pointer. */
const pointerEvent = (
  type: string,
  init: MouseEventInit & { pointerId: number },
) => Object.assign(new MouseEvent(type, init), { pointerId: init.pointerId });

/** Where each box of the frame last drawn is, along x. */
const drawnAlongX = () =>
  drawn.mock.lastCall?.[1].scene.nodes.map((node) => node.position[0]);

describe("the picture of an animated scene", () => {
  it("draws a state on the next frame, once for however many reasons", async () => {
    const { picture, canvas } = await mount(dockAndTruck);

    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    picture.resize({ width: 800, height: 600, pixelRatio: 1 });

    expect(drawn).not.toHaveBeenCalled();
    expect(frameAt(0)).toBe(true);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(drawn).toHaveBeenCalledWith(
      canvas,
      expect.objectContaining({
        size: { width: 800, height: 600, pixelRatio: 1 },
        pixelRatio: 1,
      }),
    );
    expect(drawnAlongX()).toEqual([-9, 0]);
    // The view is fitted to the box that has no key, which stays.
    expect(
      drawn.mock.lastCall?.[1].fitTo?.map((node) => node.position[0]),
    ).toEqual([-9]);
    // Nothing moves, so no frame follows.
    expect(frameAt(16)).toBe(false);
  });

  it("moves a keyed element over the frames that follow, by the seconds of the run that pass", async () => {
    const { picture } = await mount(dockAndTruck);
    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    frameAt(0);

    // `Load` moves the part to the truck, in a run played at twice its pace.
    picture.update(updateOf({ Truck: [7n] }, { speed: 2 }));

    frameAt(1000);
    expect(drawnAlongX()).toEqual([-9, 0]);
    // 50 ms later, a tenth of a second of the run has passed.
    frameAt(1050);
    expect(drawnAlongX()?.[1]).toBeCloseTo(0.4);
    // A frame that comes late counts for a tenth of a second at most.
    frameAt(5000);
    expect(drawnAlongX()?.[1]).toBeCloseTo(1.2);

    // Until the part has arrived, and no frame waits.
    let now = 5000;
    do {
      now += 100;
    } while (frameAt(now));
    expect(drawnAlongX()).toEqual([-9, 4]);
    expect(frames).toEqual([]);
  });

  it("shows a state at once when the editor says to settle, or when the run has no pace", async () => {
    const { picture } = await mount(dockAndTruck);
    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    frameAt(0);

    picture.update(updateOf({ Truck: [7n] }, { cause: "scrub", settle: true }));
    frameAt(16);
    expect(drawnAlongX()).toEqual([-9, 4]);
    expect(frames).toEqual([]);

    picture.update(updateOf({ Dock: [7n] }, { speed: Infinity }));
    frameAt(32);
    expect(drawnAlongX()).toEqual([-9, 0]);
    expect(frames).toEqual([]);
  });

  it("reads a scene at rest again when the canvas changes size", async () => {
    const { picture } = await mount(`return (
      <Animated.Scene>
        <box key="floor" size={[width / 100, 1, height / 100]} />
      </Animated.Scene>
    );`);
    picture.update(updateOf({}, { settle: true }));
    frameAt(0);

    picture.resize({ width: 800, height: 600, pixelRatio: 1 });
    frameAt(16);

    expect(drawn.mock.lastCall?.[1].scene.nodes).toEqual([
      expect.objectContaining({ size: [8, 1, 6] }),
    ]);
  });

  it("keeps the frame before and says why when a state cannot be drawn", async () => {
    const { picture, notify } = await mount(`return (
      <Animated.Scene>
        {places.Dock.tokens.map((part) => (
          <sphere key={part.id} position={[part.weight, 0, 0]} radius={1 / (part.weight - 3)} />
        ))}
      </Animated.Scene>
    );`);
    picture.update(updateOf({ Dock: [5n] }, { settle: true }));
    frameAt(0);
    expect(notify).not.toHaveBeenCalled();

    // A part that weighs three has a radius that is no number.
    picture.update(updateOf({ Dock: [5n, 3n] }));
    frameAt(16);
    picture.update(updateOf({ Dock: [5n, 3n] }));
    frameAt(32);

    expect(drawnAlongX()).toEqual([5]);
    // Told once, for as long as it stays the same.
    expect(notify.mock.calls).toEqual([
      [[{ message: "`radius` of `<sphere>` takes a number." }]],
    ]);

    picture.update(updateOf({ Dock: [5n, 4n] }));
    frameAt(48);
    expect(notify).toHaveBeenLastCalledWith([]);
  });

  it("says which key is on more than one element", async () => {
    const { picture, notify } = await mount(`return (
      <Animated.Scene>
        <box key="a" />
        <box key="a" position={[2, 0, 0]} />
      </Animated.Scene>
    );`);

    picture.update(updateOf({}, { settle: true }));
    frameAt(0);

    expect(notify).toHaveBeenCalledWith([
      {
        message:
          "The key a is on more than one element. A key names one thing in the whole scene, so only the first element moves.",
      },
    ]);
  });

  it("says what the browser cannot draw", async () => {
    const { picture, notify } = await mount(dockAndTruck);
    drawn.mockImplementation(() => {
      throw new Error("A 3D scene needs WebGL.");
    });

    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    frameAt(0);

    expect(notify).toHaveBeenCalledWith([
      { message: "A 3D scene needs WebGL." },
    ]);
  });

  it("asks before it loads a model from another host", async () => {
    const { picture, notify } = await mount(`return (
      <Animated.Scene models={{ Crate: "https://models.example/crate.glb" }}>
        <model key="a" name="Crate" />
      </Animated.Scene>
    );`);

    picture.update(updateOf({}, { settle: true }));
    frameAt(0);

    expect(drawn.mock.lastCall?.[1].models).toEqual(
      new Map([["Crate", "https://models.example/crate.glb"]]),
    );
    const notices = notify.mock.lastCall?.[0] ?? [];
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toBe(
      "This scene draws models stored on models.example.",
    );
    expect(notices[0]?.action?.label).toBe("Load models from models.example");
  });

  it("turns the view with a drag and the wheel, and goes back on a double click", async () => {
    const { picture, canvas } = await mount(dockAndTruck);
    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    frameAt(0);
    const orbit = () => drawn.mock.lastCall?.[1].orbit;
    expect(canvas.style.cursor).toBe("grab");

    canvas.dispatchEvent(
      pointerEvent("pointerdown", { pointerId: 1, clientX: 10, clientY: 10 }),
    );
    // Another pointer turns nothing.
    canvas.dispatchEvent(
      pointerEvent("pointermove", { pointerId: 2, clientX: 900, clientY: 900 }),
    );
    canvas.dispatchEvent(
      pointerEvent("pointermove", { pointerId: 1, clientX: 110, clientY: 10 }),
    );
    canvas.dispatchEvent(pointerEvent("pointerup", { pointerId: 1 }));
    canvas.dispatchEvent(
      pointerEvent("pointermove", { pointerId: 1, clientX: 500, clientY: 10 }),
    );
    frameAt(16);
    expect(orbit()?.yaw).toBeCloseTo(0.8);

    const wheel = new WheelEvent("wheel", { deltaY: -32, cancelable: true });
    canvas.dispatchEvent(wheel);
    frameAt(32);
    expect(wheel.defaultPrevented).toBe(true);
    expect(orbit()?.zoom).toBeGreaterThan(1);

    canvas.dispatchEvent(new MouseEvent("dblclick"));
    frameAt(48);
    expect(orbit()).toEqual({ yaw: 0, pitch: 0, zoom: 1 });
  });

  it("leaves the pointer alone in a scene that does not turn", async () => {
    const { picture, canvas } = await mount(
      `return <Animated.Scene><box key="a" /></Animated.Scene>;`,
    );
    picture.update(updateOf({}, { settle: true }));
    frameAt(0);

    const wheel = new WheelEvent("wheel", { deltaY: -32, cancelable: true });
    canvas.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(false);
    expect(canvas.style.cursor).toBe("");
    expect(frames).toEqual([]);
  });

  it("stops with its canvas: no frame waits, and the pointer does nothing", async () => {
    const { picture, canvas } = await mount(dockAndTruck);
    picture.update(updateOf({ Dock: [7n] }, { settle: true }));
    frameAt(0);
    picture.update(updateOf({ Truck: [7n] }));

    picture.dispose();

    expect(disposeScene).toHaveBeenCalledWith(canvas);
    expect(frames).toEqual([]);
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -32 }));
    expect(frames).toEqual([]);
    expect(canvas.style.cursor).toBe("");
  });
});
