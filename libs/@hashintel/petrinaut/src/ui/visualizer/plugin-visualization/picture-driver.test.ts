/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPictureDriver, maxAnimatedFirings } from "./picture-driver";

import type {
  DrawVisualizer,
  VisualizerCanvasSize,
  VisualizerFiring,
  VisualizerFrame,
  VisualizerNotice,
  VisualizerChoice,
  VisualizerLightControls,
  VisualizerProgress,
  VisualizerState,
  VisualizerSurface,
  VisualizerTooltip,
  VisualizerViewControls,
} from "../../plugins/plugin-visualizer";
import type { PictureStatus, PictureView } from "./picture-driver";

/** A state with `count` tokens in the one place. */
const stateOf = (count: number): VisualizerState => ({
  places: { Dock: { count, tokens: [] } },
  parameters: {},
});
const firingOf = (count: number): VisualizerFiring => ({
  time: count,
  transitions: ["Load"],
  state: stateOf(count),
});

/** The view as it goes on over `firings`, and as it is put at a state. */
const passed = (...counts: number[]): PictureView => {
  const last = counts.at(-1) ?? 0;
  return {
    state: { ok: true, state: stateOf(last) },
    time: last,
    speed: 2,
    firings: counts.map(firingOf),
    animated: true,
  };
};
const putAt = (count: number): PictureView => ({
  ...passed(count),
  firings: null,
});

const small: VisualizerCanvasSize = { width: 320, height: 200, pixelRatio: 2 };
const large: VisualizerCanvasSize = { width: 640, height: 400, pixelRatio: 2 };

/** A frame in short: what was drawn, the firings that led there, and whether to move. */
const inShort = ({ compiled, state, firings, animate }: VisualizerFrame) =>
  `${String(compiled)}: ${state.places.Dock?.count} after [${firings
    .map((firing) => firing.state.places.Dock?.count)
    .join(" ")}]${animate ? "" : " at once"}`;

/** A driver whose picture writes down what it draws. `mount` runs with each new picture. */
const recorder = (
  mount: (draw: DrawVisualizer) => DrawVisualizer | Promise<DrawVisualizer> = (
    draw,
  ) => draw,
) => {
  const surfaces: VisualizerSurface[] = [];
  const frames: VisualizerFrame[] = [];
  const statuses: PictureStatus[] = [];
  const notices: (readonly VisualizerNotice[])[] = [];
  const tooltips: (VisualizerTooltip | null)[] = [];
  const progress: (VisualizerProgress | null)[] = [];
  const choices: (VisualizerChoice | null)[] = [];
  const viewControls: (VisualizerViewControls | null)[] = [];
  const lightControls: (VisualizerLightControls | null)[] = [];
  const element = document.createElement("div");
  const driver = createPictureDriver({
    visualizer: {
      mount: (surface) => {
        surfaces.push(surface);
        return mount((frame) => frames.push(frame));
      },
    },
    element,
    onStatus: (status) => statuses.push(status),
    onNotices: (said) => notices.push(said),
    onTooltip: (tooltip) => tooltips.push(tooltip),
    onProgress: (said) => progress.push(said),
    onChoice: (offered) => choices.push(offered),
    onViewControls: (offered) => viewControls.push(offered),
    onLightControls: (offered) => lightControls.push(offered),
  });
  return {
    driver,
    element,
    surfaces,
    frames,
    statuses,
    notices,
    tooltips,
    progress,
    choices,
    viewControls,
    lightControls,
    drawn: () => frames.map(inShort),
  };
};

/** Lets the plugin load, then the browser paint. */
const paint = async () => {
  await vi.advanceTimersByTimeAsync(0);
  vi.advanceTimersToNextFrame();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createPictureDriver", () => {
  it("draws once it has a size, a compiled code and a state, whichever comes last", async () => {
    const tell = {
      size: ({ driver }: ReturnType<typeof recorder>) => driver.resize(small),
      code: ({ driver }: ReturnType<typeof recorder>) => driver.load("a"),
      state: ({ driver }: ReturnType<typeof recorder>) => driver.show(putAt(2)),
    };
    for (const order of [
      ["size", "code", "state"],
      ["state", "size", "code"],
      ["code", "state", "size"],
    ] as const) {
      const recorded = recorder();
      const [first, second, third] = order;
      tell[first](recorded);
      tell[second](recorded);
      await paint();
      expect(recorded.drawn()).toEqual([]);
      tell[third](recorded);
      await paint();
      expect(recorded.drawn()).toEqual(["a: 2 after [] at once"]);
    }
  });

  it("starts no picture before a code compiled", async () => {
    const { driver, element, surfaces } = recorder();
    driver.resize(small);
    driver.show(putAt(1));
    await paint();

    expect(surfaces).toHaveLength(0);
    expect(element.childElementCount).toBe(0);
  });

  it("draws once a frame for all that changed, with every firing in order", async () => {
    const { driver, drawn, frames } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(0));
    await paint();

    driver.show(passed(1, 2));
    driver.show(passed(3));
    driver.resize(large);
    await paint();
    await paint();

    expect(drawn()).toEqual(["a: 0 after [] at once", "a: 3 after [1 2 3]"]);
    expect(frames[1]).toMatchObject({ size: large, time: 3, speed: 2 });
  });

  it("lets a picture go on with its moves when it asks for a draw, or has another size", async () => {
    const { driver, surfaces, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    await paint();

    surfaces[0]?.redraw();
    surfaces[0]?.redraw();
    await paint();
    driver.resize(large);
    await paint();

    expect(drawn().slice(1)).toEqual(["a: 1 after []", "a: 1 after []"]);
  });

  it("asks for the state at once when the view was put there, whatever passed in the same frame", async () => {
    const { driver, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(0));
    await paint();

    driver.show(passed(1));
    driver.show(putAt(7));
    driver.show(passed(8));
    await paint();
    driver.show(passed(9));
    await paint();

    expect(drawn().slice(1)).toEqual([
      "a: 8 after [] at once",
      "a: 9 after [9]",
    ]);
  });

  it("asks for the state at once when more passed in a frame than a picture can draw the way through", async () => {
    const { driver, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(0));
    await paint();

    for (let count = 1; count <= maxAnimatedFirings + 1; count++) {
      driver.show(passed(count));
    }
    await paint();

    expect(drawn().slice(1)).toEqual([
      `a: ${maxAnimatedFirings + 1} after [] at once`,
    ]);
  });

  it("never lets a picture move for a person who switched animations off", async () => {
    const { driver, surfaces, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show({ ...passed(1), animated: false });
    await paint();
    surfaces[0]?.redraw();
    await paint();

    expect(drawn()).toEqual(["a: 1 after [] at once", "a: 1 after [] at once"]);
  });

  it("draws other code at once, on the same canvas", async () => {
    const { driver, surfaces, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    await paint();
    driver.show(passed(2));
    driver.load("b");
    await paint();

    expect(drawn().at(-1)).toBe("b: 2 after [] at once");
    expect(surfaces).toHaveLength(1);
  });

  it("keeps the drawing buffer at the size in device pixels", async () => {
    const { driver, element } = recorder();
    driver.resize({ width: 100.4, height: 50, pixelRatio: 1.5 });
    driver.load("a");
    driver.show(putAt(1));
    await paint();

    const canvas = element.querySelector("canvas");
    expect([canvas?.width, canvas?.height]).toEqual([151, 75]);
  });

  it("waits for a plugin that loads what it draws with, then shows the state at once", async () => {
    let arrive = () => {};
    const { driver, statuses, drawn } = recorder(
      (draw) =>
        new Promise((resolve) => {
          arrive = () => resolve(draw);
        }),
    );
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    driver.show(passed(2));
    await paint();
    expect(drawn()).toEqual([]);
    expect(statuses).toEqual([{ kind: "loading" }]);

    arrive();
    await paint();
    expect(drawn()).toEqual(["a: 2 after [] at once"]);
    expect(statuses).toEqual([{ kind: "loading" }, { kind: "ready" }]);
  });

  it("says when a state cannot be handed over, and goes on with the next one that can", async () => {
    const { driver, statuses, drawn } = recorder();
    const tooMany: PictureView = {
      ...passed(2),
      state: { ok: false, message: "Dock holds too many tokens." },
    };
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    await paint();
    driver.show(tooMany);
    await paint();
    driver.show(tooMany);
    await paint();
    driver.show(passed(3));
    await paint();

    expect(statuses.slice(1)).toEqual([
      { kind: "ready" },
      { kind: "state", message: "Dock holds too many tokens." },
      { kind: "ready" },
    ]);
    expect(drawn()).toEqual(["a: 1 after [] at once", "a: 3 after [] at once"]);
  });

  it("ends a picture whose draw throws, and starts another with the next code", async () => {
    const error = new Error("no context");
    const {
      driver,
      element,
      surfaces,
      statuses,
      tooltips,
      progress,
      choices,
      viewControls,
      lightControls,
      drawn,
    } = recorder((draw) => (frame) => {
      if (frame.compiled === "bad") {
        // The draw it asked for goes with it, and holds back no other.
        surfaces.at(-1)?.redraw();
        throw error;
      }
      draw(frame);
    });
    driver.resize(small);
    driver.load("bad");
    driver.show(putAt(1));
    await paint();
    expect(statuses.at(-1)).toEqual({ kind: "plugin", error });
    expect(surfaces[0]?.signal.aborted).toBe(true);
    // What it said on hover goes too, and it says nothing more.
    surfaces[0]?.showTooltip({ text: "Too late.", x: 0, y: 0 });
    expect(tooltips).toEqual([null]);
    surfaces[0]?.showProgress({ label: "Too late", done: 0, total: 1 });
    expect(progress).toEqual([null]);
    surfaces[0]?.showChoice({
      label: "Camera",
      options: ["Too late"],
      selected: "Too late",
      select: () => {},
    });
    expect(choices).toEqual([null]);
    surfaces[0]?.showViewControls({
      dragMoves: false,
      setDragMoves: () => {},
      zoomIn: () => {},
      zoomOut: () => {},
      reset: null,
    });
    expect(viewControls).toEqual([null]);
    surfaces[0]?.showLightControls({
      presets: ["Too late"],
      preset: "Too late",
      choosePreset: () => {},
      sliders: [],
      set: () => {},
      reset: null,
    });
    expect(lightControls).toEqual([null]);

    // Nothing but other code gives it another chance.
    driver.show(passed(2));
    driver.resize(large);
    surfaces[0]?.redraw();
    await paint();
    expect(drawn()).toEqual([]);

    driver.load("bad");
    await paint();
    driver.load("good");
    await paint();
    expect(drawn()).toEqual(["good: 2 after [] at once"]);
    expect(statuses.slice(-2)).toEqual([
      { kind: "loading" },
      { kind: "ready" },
    ]);
    expect(surfaces).toHaveLength(3);
    expect([...element.children]).toEqual([surfaces[2]?.canvas]);
  });

  it("takes back what a picture said when it ends with an error", async () => {
    const { driver, surfaces, statuses, notices } = recorder(() => (frame) => {
      if (frame.state.places.Dock?.count === 2) {
        throw new Error("no crate");
      }
    });
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    await paint();
    const load = { label: "Allow", run: () => {} };
    surfaces[0]?.notify([{ message: "A model waits.", action: load }]);

    driver.show(putAt(2));
    await paint();
    expect(statuses.at(-1)?.kind).toBe("plugin");
    expect(notices.at(-1)).toEqual([]);
  });

  it("reports a picture that cannot start, whether it throws or its promise rejects", async () => {
    const error = new Error("no WebGL");
    for (const fail of [
      () => {
        throw error;
      },
      () => Promise.reject<DrawVisualizer>(error),
    ]) {
      let failures = 1;
      const { driver, statuses, drawn } = recorder((draw) =>
        failures-- > 0 ? fail() : draw,
      );
      driver.resize(small);
      driver.load("a");
      driver.show(putAt(1));
      await paint();
      expect(statuses).toEqual([
        { kind: "loading" },
        { kind: "plugin", error },
      ]);

      driver.load("b");
      await paint();
      expect(drawn()).toEqual(["b: 1 after [] at once"]);
    }
  });

  it("calls nothing and says nothing once it is disposed of", async () => {
    const { driver, element, surfaces, notices, drawn } = recorder();
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    await paint();
    surfaces[0]?.redraw();
    driver.dispose();
    surfaces[0]?.redraw();
    surfaces[0]?.notify([{ message: "Too late." }]);
    await paint();

    expect(surfaces[0]?.signal.aborted).toBe(true);
    expect(drawn()).toHaveLength(1);
    expect(notices.flat()).toEqual([]);
    expect(element.childElementCount).toBe(0);
  });

  it("drops a picture that finishes loading after it was disposed of", async () => {
    let arrive = () => {};
    const { driver, statuses, drawn } = recorder(
      (draw) =>
        new Promise((resolve) => {
          arrive = () => resolve(draw);
        }),
    );
    driver.resize(small);
    driver.load("a");
    driver.show(putAt(1));
    driver.dispose();
    arrive();
    await paint();

    expect(statuses).toEqual([{ kind: "loading" }]);
    expect(drawn()).toEqual([]);
  });
});
