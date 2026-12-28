/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compileScene, placesOf } from "./animated-scene.test-helpers";
import { modelStore } from "./model-store";
import { mountAnimatedScene } from "./picture";
import { drawScene } from "./scene-renderer";

import type {
  VisualizerFrame,
  VisualizerNotice,
  VisualizerState,
} from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";

// The renderer needs WebGL, and reads colours through a canvas. Neither is
// here, and neither is what a picture is: it decides what to draw, and when.
vi.mock("./scene-renderer", async () => {
  const { Color } = await import("three");
  return { drawScene: vi.fn(), colorOf: (css: string) => new Color(css) };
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
const mount = async (code: string, state: VisualizerState) => {
  const canvas = document.createElement("canvas");
  // jsdom has no pointer capture.
  canvas.setPointerCapture = vi.fn();
  const notify = vi.fn<(notices: readonly VisualizerNotice[]) => void>();
  const redraw = vi.fn();
  const controller = new AbortController();
  ending.push(controller);
  const draw = mountAnimatedScene({
    canvas,
    signal: controller.signal,
    redraw,
    notify,
  });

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
    redraw,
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

/** Where each box last drawn is, along x. */
const drawnAlongX = () =>
  drawn.mock.lastCall?.[1].scene.nodes.map((node) => node.position[0]);

describe("the picture of an animated scene", () => {
  it("draws the state it is given, and asks for no other draw while nothing moves", async () => {
    const { canvas, redraw } = await mount(
      dockAndTruck,
      holding({ Dock: [7n] }),
    );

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

  it("moves a keyed element over the draws after a firing, by the seconds of the run that pass", async () => {
    const { draw } = await mount(dockAndTruck, holding({ Dock: [7n] }));

    // `Load` moves the part to the truck, in a run played at twice its pace.
    const firing = { ...loaded(holding({ Truck: [7n] })), speed: 2 };
    expect(draw(1000, firing)).toBe(true);
    expect(drawnAlongX()).toEqual([-9, 0]);
    // 50 ms later, a tenth of a second of the run has passed.
    expect(draw(50)).toBe(true);
    expect(drawnAlongX()?.[1]).toBeCloseTo(0.4);
    // A draw that comes late counts for a tenth of a second at most.
    expect(draw(4000)).toBe(true);
    expect(drawnAlongX()?.[1]).toBeCloseTo(1.2);

    // Until the part has arrived.
    let draws = 0;
    while (draw(100)) {
      draws += 1;
    }
    expect(draws).toBe(3);
    expect(drawnAlongX()).toEqual([-9, 4]);
  });

  it("goes through every firing since the last draw", async () => {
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

    // On its way to the truck, though the state in view has it on the dock.
    expect(drawnAlongX()?.[1]).toBeGreaterThan(0);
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
        <Animated.Scene>
          <box key="floor" size={[width / 100, 1, height / 100]} />
        </Animated.Scene>
      );`,
      holding({}),
    );

    draw(16, { size: { width: 800, height: 600, pixelRatio: 1 } });

    expect(drawn.mock.lastCall?.[1].scene.nodes).toEqual([
      expect.objectContaining({ size: [8, 1, 6] }),
    ]);
  });

  it("keeps the state before and says why when one cannot be drawn", async () => {
    const { draw, notify } = await mount(
      `return (
        <Animated.Scene>
          {places.Dock.tokens.map((part) => (
            <sphere key={part.id} position={[part.weight, 0, 0]} radius={1 / (part.weight - 3)} />
          ))}
        </Animated.Scene>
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

  it("says which key is on more than one element", async () => {
    const { notify } = await mount(
      `return (
        <Animated.Scene>
          <box key="a" />
          <box key="a" position={[2, 0, 0]} />
        </Animated.Scene>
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

  it("asks before it loads a model from another host", async () => {
    const { notify } = await mount(
      `return (
        <Animated.Scene models={{ Crate: "https://models.example/crate.glb" }}>
          <model key="a" name="Crate" />
        </Animated.Scene>
      );`,
      holding({}),
    );

    expect(drawn.mock.lastCall?.[1].models).toEqual(
      new Map([["Crate", "https://models.example/crate.glb"]]),
    );
    expect(notify).toHaveBeenCalledExactlyOnceWith([
      {
        message: "This scene draws models stored on models.example.",
        action: {
          label: "Load models from models.example",
          run: expect.any(Function) as () => void,
        },
      },
    ]);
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
    expect(orbit()).toEqual({ yaw: 0, pitch: 0, zoom: 1 });
  });

  it("leaves the pointer alone in a scene that does not turn", async () => {
    const { canvas, redraw } = await mount(
      `return <Animated.Scene><box key="a" /></Animated.Scene>;`,
      holding({}),
    );

    const wheel = new WheelEvent("wheel", { deltaY: -32, cancelable: true });
    canvas.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(false);
    expect(canvas.style.cursor).toBe("");
    expect(redraw).not.toHaveBeenCalled();
  });

  it("keeps a model from one program to the next, and lets it go when it ends", async () => {
    const url = "https://models.example/kept.glb";
    const scene = (models: string) =>
      `return <Animated.Scene models={${models}}><box /></Animated.Scene>;`;
    const { draw, end } = await mount(
      scene(`{ Kept: "${url}", Left: "https://models.example/left.glb" }`),
      holding({}),
    );
    draw(0);
    expect([...modelStore.getStates().keys()]).toEqual([
      url,
      "https://models.example/left.glb",
    ]);

    draw(0, { compiled: await compileScene(scene(`{ Again: "${url}" }`)) });
    expect([...modelStore.getStates().keys()]).toEqual([url]);

    end();
    expect([...modelStore.getStates().keys()]).toEqual([]);
  });

  it("asks for nothing once it ended: not for the pointer, and not for a model", async () => {
    const { canvas, redraw, end } = await mount(
      dockAndTruck,
      holding({ Dock: [7n] }),
    );

    end();
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -32 }));
    const asking = new AbortController();
    modelStore.request("https://models.example/another.glb", asking.signal);
    asking.abort();

    expect(redraw).not.toHaveBeenCalled();
  });
});
