/** @vitest-environment jsdom */
/**
 * What a viewer sees of an animated scene while a run is played, paused and
 * scrubbed: the editor's driver gives the picture the states the view of the
 * run passes, and the picture draws them on animation frames.
 *
 * Nothing but the renderer and the frames is stubbed, so each test holds what
 * the editor and the plugin do together today. How a picture animates
 * discrete events is not decided. A test named "today" holds behaviour that
 * decision may change: when it fails, rewrite it with what was decided. A
 * test marked `it.fails` holds what was already agreed and is not so yet:
 * when it starts to pass, take the mark off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPictureDriver } from "../../../visualizer/plugin-visualization/picture-driver";
import { compileScene } from "./animated-scene.test-helpers";
import { mountAnimatedScene } from "./picture";
import { drawScene } from "./renderer";

import type { NetState } from "../../../visualizer/net-state";
import type {
  PictureDriver,
  PictureProblem,
  PictureRun,
} from "../../../visualizer/plugin-visualization/picture-driver";
import type { RunView } from "../../../visualizer/plugin-visualization/plan-updates";
import type {
  VisualizerSurface,
  VisualizerUpdate,
} from "../../plugin-visualizer";
import type { ViewPlaces } from "@hashintel/petrinaut-core";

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

// The renderer needs WebGL, which is not here either.
vi.mock("./renderer", () => ({ drawScene: vi.fn(), disposeScene: vi.fn() }));
const draw = vi.mocked(drawScene);

/** The animation frames asked for and not yet run. */
const frames: FrameRequestCallback[] = [];

/** Milliseconds from one animation frame to the next: forty frames a second. */
const frameLength = 25;
/** One frame, in seconds. */
const oneFrame = frameLength / 1000;

/** The drivers a test started, which the editor would end with their canvas. */
const drivers: PictureDriver[] = [];

/** Where the box was in each frame that was drawn, along x. */
let shown: number[] = [];
/** How high it was in the frame last drawn. */
let height = Number.NaN;
/** What a draw fails with, while it does. */
let drawFailure: Error | null = null;

beforeEach(() => {
  frames.length = 0;
  shown = [];
  height = Number.NaN;
  drawFailure = null;
  draw.mockReset();
  draw.mockImplementation((_canvas, { scene }) => {
    if (drawFailure) {
      throw drawFailure;
    }
    shown.push(scene.nodes[0]?.position[0] ?? Number.NaN);
    height = scene.nodes[0]?.position[1] ?? Number.NaN;
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
    frames.push(frame),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames.length = 0;
  });
});

afterEach(() => {
  for (const driver of drivers.splice(0)) {
    driver.dispose();
  }
  vi.unstubAllGlobals();
});

const stateOf = (held: {
  Dock?: readonly { id: bigint; weight: number }[];
  Truck?: readonly { id: bigint; weight: number }[];
}): NetState => {
  // Keyed by names a user chose, so built with no prototype.
  const places = Object.create(null) as Record<string, ViewPlaces[string]>;
  for (const [name, tokens = []] of [
    ["Dock", held.Dock],
    ["Truck", held.Truck],
  ] as const) {
    places[name] = { count: tokens.length, tokens: [...tokens] };
  }
  return { ok: true, places, parameters: {} };
};

/**
 * A discrete run that fires `Load` once per second from second 1. Each
 * firing puts one more part in the truck.
 */
const loading: PictureRun = (() => {
  const stateOfEvent = (index: number) =>
    stateOf({
      Truck: Array.from({ length: index }, (_, part) => ({
        id: BigInt(part),
        weight: 1,
      })),
    });
  const eventAt = (time: number) => Math.max(0, Math.floor(time));
  return {
    continuous: false,
    eventAt,
    eventAfter: (index) => index + 1,
    timeOf: (index) => index,
    firingOf: (index) =>
      index === 0 ? null : { index, time: index, transitions: ["Load"] },
    stateOf: stateOfEvent,
    stateAt: (time) => stateOfEvent(eventAt(time)),
  };
})();

/** One carriage, which each `Load` puts four further along, in a second of the run. */
const carriage = `return (
  <Animated.Scene>
    <box key="carriage" position={[places.Truck.count * 4, 0, 0]} move={{ duration: 1, ease: "linear" }} />
  </Animated.Scene>
);`;

/**
 * A run with dynamics and no firing: the one part on the dock gains a unit
 * of weight each second.
 */
const filling: PictureRun = (() => {
  const stateAt = (time: number) =>
    stateOf({ Dock: [{ id: 1n, weight: time }] });
  return {
    continuous: true,
    eventAt: () => 0,
    eventAfter: () => null,
    timeOf: () => 0,
    firingOf: () => null,
    stateOf: () => stateAt(0),
    stateAt,
  };
})();

/**
 * A run with dynamics that also fires `Load` once per second from second 1:
 * the part on the dock gains weight, and each firing puts a part in the truck.
 */
const fillingAndLoading: PictureRun = (() => {
  const stateAt = (time: number) =>
    stateOf({
      Dock: [{ id: 1n, weight: time }],
      Truck: Array.from({ length: Math.floor(time) }, (_, part) => ({
        id: BigInt(part + 2),
        weight: 1,
      })),
    });
  return {
    continuous: true,
    eventAt: (time) => Math.max(0, Math.floor(time)),
    eventAfter: (index) => index + 1,
    timeOf: (index) => index,
    firingOf: (index) =>
      index === 0 ? null : { index, time: index, transitions: ["Load"] },
    stateOf: (index) => stateAt(index),
    stateAt,
  };
})();

/**
 * A gauge that follows the part's weight with no delay, and that each `Load`
 * lifts by four in a second of the run.
 */
const liftedGauge = `return (
  <Animated.Scene>
    {places.Dock.tokens.map((part) => (
      <box
        key={part.id}
        position={[part.weight, places.Truck.count * 4, 0]}
        move={{ duration: 0, on: { Load: { duration: 1, ease: "linear" } } }}
      />
    ))}
  </Animated.Scene>
);`;

/** A gauge that stands as far along as the part weighs, with the timing `move` gives it. */
const gauge = (move = "") => `return (
  <Animated.Scene>
    {places.Dock.tokens.map((part) => (
      <box key={part.id} position={[part.weight, 0, 0]} ${move} />
    ))}
  </Animated.Scene>
);`;

/**
 * Shows `run` from its start in a picture of `code`, as the editor does.
 * `animate` is the user's Animations setting.
 */
const showRun = async (
  code: string,
  run: PictureRun,
  { animate = true, speed = 1 } = {},
) => {
  const canvas = document.createElement("canvas");
  const notify = vi.fn<VisualizerSurface["notify"]>();
  const problems: (PictureProblem | null)[] = [];
  /** Every update the driver gave the picture. */
  const given: VisualizerUpdate[] = [];
  const driver = createPictureDriver(
    (size) => {
      const picture = mountAnimatedScene({ canvas, size, notify });
      return {
        ...picture,
        update: (update) => {
          given.push(update);
          picture.update(update);
        },
      };
    },
    (problem) => problems.push(problem),
  );
  drivers.push(driver);
  driver.resize({ width: 400, height: 300, pixelRatio: 1 });
  driver.load(await compileScene(code));

  /** The clock of the page, and the viewed time of the run, in milliseconds. */
  let now = 0;
  let viewed = 0;
  let view: RunView = { time: 0, movedBy: "reset", speed };
  driver.follow(run, view, animate);

  /** The next animation frame. Whether the picture drew in it. */
  const frame = (): boolean => {
    now += frameLength;
    const waiting = frames.shift();
    waiting?.(now);
    return waiting !== undefined;
  };
  const framesIn = (seconds: number): number => {
    const count = Math.round((seconds * 1000) / frameLength);
    if (Math.abs(count * frameLength - seconds * 1000) > 1e-6) {
      throw new Error(`${seconds} s is no whole number of frames.`);
    }
    return count;
  };
  frame();

  return {
    given,
    notify,
    problems,
    /**
     * Play goes on for `seconds` of the page's clock. In each frame the
     * view moves, which gives the picture its states, and the picture draws.
     */
    play: (seconds: number) => {
      for (let count = framesIn(seconds); count > 0; count--) {
        viewed += frameLength * speed;
        view = { ...view, time: viewed / 1000, movedBy: "playback" };
        driver.moved(view);
        frame();
      }
    },
    /** The view stays where it is for `seconds` of the page's clock. */
    wait: (seconds: number) => {
      for (let count = framesIn(seconds); count > 0; count--) {
        frame();
      }
    },
    /** Seconds of the page's clock until no frame waits, the view staying where it is. */
    secondsToRest: (): number => {
      let count = 0;
      while (frame()) {
        count += 1;
      }
      return (count * frameLength) / 1000;
    },
    /** A pause changes neither the viewed time nor what moved it: the store only tells its readers. */
    pause: () => driver.moved(view),
    /** Puts the view at `time`, as a click or one move of a drag on the timeline does. */
    scrub: (time: number) => {
      viewed = time * 1000;
      view = { ...view, time, movedBy: "scrub" };
      driver.moved(view);
    },
    /** Puts the view on the event at `time`, the one next to the event in view. */
    step: (time: number) => {
      viewed = time * 1000;
      view = { ...view, time, movedBy: "step" };
      driver.moved(view);
    },
    /** The user changes the Animations setting, which follows the run anew. */
    setAnimations: (on: boolean) => driver.follow(run, view, on),
    /** The viewed time of the run, in seconds. */
    viewedTime: () => viewed / 1000,
    /** Where the box is in the frame last drawn. */
    at: () => shown.at(-1) ?? Number.NaN,
    /** Whether the picture waits for no frame: nothing is on its way. */
    atRest: () => frames.length === 0,
  };
};

describe("a pause in the middle of a move, today", () => {
  it("gives the picture nothing: the move runs on to its end while the run stands still", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);
    expect(run.at()).toBeCloseTo(2);
    const givenBefore = run.given.length;

    run.pause();

    expect(run.given).toHaveLength(givenBefore);
    run.wait(0.25);
    expect(run.at()).toBeCloseTo(3);
    run.wait(0.25);
    expect(run.at()).toBeCloseTo(4);
    expect(run.atRest()).toBe(true);
  });

  it("runs on at the speed of the play before", async () => {
    const run = await showRun(carriage, loading, { speed: 2 });
    // Half a second of the page for the first second of the run, then half the move.
    run.play(0.75);
    expect(run.viewedTime()).toBe(1.5);
    expect(run.at()).toBeCloseTo(2);

    run.pause();

    run.wait(0.125);
    expect(run.at()).toBeCloseTo(3);
    expect(run.secondsToRest()).toBeCloseTo(0.125);
  });
});

describe("a scrub in the middle of a move", () => {
  it("shows the state a scrub back lands on, in the next frame, with nothing on its way", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);

    run.scrub(0.5);
    run.wait(oneFrame);

    expect(run.given.at(-1)).toMatchObject({ cause: "scrub", settle: true });
    expect(run.at()).toBe(0);
    expect(run.atRest()).toBe(true);
  });

  it("shows the state a scrub over several firings lands on, in the next frame", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);

    run.scrub(3.2);
    run.wait(oneFrame);

    expect(run.given.at(-1)).toMatchObject({ cause: "scrub", settle: true });
    expect(run.at()).toBe(12);
    expect(run.atRest()).toBe(true);
  });

  it("today: leaves the move to run on when the scrub stays on the same firing", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);
    const givenBefore = run.given.length;

    run.scrub(1.8);

    expect(run.given).toHaveLength(givenBefore);
    run.wait(0.25);
    expect(run.at()).toBeCloseTo(3);
    expect(run.atRest()).toBe(false);
  });

  it("today: draws the way through a scrub forward over one firing, after the move under way", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);

    run.scrub(2.2);

    expect(run.given.at(-1)).toMatchObject({
      cause: "scrub",
      settle: false,
      event: { index: 2 },
    });
    // The half of the first move that was left, at twice the pace.
    run.wait(0.25);
    expect(run.at()).toBeCloseTo(4);
    // Then the firing the scrub crossed, in a second of its own.
    run.wait(0.5);
    expect(run.at()).toBeCloseTo(6);
    expect(run.secondsToRest()).toBeCloseTo(0.5);
    expect(run.at()).toBe(8);
  });

  // Decided for every scrub: it jumps straight to the state it lands on, and
  // replays no animation.
  it.fails("jumps straight to the state a scrub forward over one firing lands on", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);

    run.scrub(2.2);
    run.wait(oneFrame);

    expect(run.at()).toBe(8);
    expect(run.atRest()).toBe(true);
  });

  it("today: replays every firing of a drag forward that crosses them one at a time", async () => {
    const run = await showRun(carriage, loading);
    run.play(0.5);
    const givenBefore = run.given.length;

    // Three moves of the pointer, a frame apart, each over one firing.
    for (const time of [1.1, 2.1, 3.1]) {
      run.scrub(time);
      run.wait(oneFrame);
    }

    expect(
      run.given.slice(givenBefore).map(({ cause, settle }) => [cause, settle]),
    ).toEqual([
      ["scrub", false],
      ["scrub", false],
      ["scrub", false],
    ]);
    // The pointer has stopped, and the carriage is a third of the way.
    expect(run.at()).toBeLessThan(4);
    run.wait(1);
    expect(run.at()).toBeLessThan(12);
    expect(run.atRest()).toBe(false);
  });
});

describe("a user who switched animations off", () => {
  it("is shown each state play reaches in the next frame, with nothing on its way", async () => {
    const run = await showRun(carriage, loading, { animate: false });

    run.play(1);

    expect(run.given.every(({ settle }) => settle)).toBe(true);
    expect(run.at()).toBe(4);
    expect(run.atRest()).toBe(true);
  });

  it("is shown the state in view at once when the setting changes in the middle of a move", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);
    expect(run.at()).toBeCloseTo(2);

    run.setAnimations(false);
    run.wait(oneFrame);

    expect(run.given.at(-1)).toMatchObject({ settle: true });
    expect(run.at()).toBe(4);
    expect(run.atRest()).toBe(true);
  });
});

describe("a system that asks for reduced motion, today", () => {
  it("is not read by the picture, which moves as it is told", async () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    vi.stubGlobal("matchMedia", matchMedia);
    const run = await showRun(carriage, loading);

    run.play(1.5);

    // The editor says with `settle` whether to move. What it reads to say
    // so is held in `plugin-visualization.test.tsx`.
    expect(matchMedia).not.toHaveBeenCalled();
    expect(run.at()).toBeCloseTo(2);
    expect(run.atRest()).toBe(false);
  });
});

describe("a draw that fails", () => {
  it("is said over the picture, and the next draw that works shows the move where it is by then", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.2);
    expect(run.at()).toBeCloseTo(0.8);

    // The WebGL context is lost for a fifth of a second.
    drawFailure = new Error("A 3D scene needs WebGL.");
    run.play(0.2);
    expect(run.notify.mock.calls).toEqual([
      [[{ message: "A 3D scene needs WebGL." }]],
    ]);
    expect(run.at()).toBeCloseTo(0.8);

    drawFailure = null;
    run.play(oneFrame);

    // The move went on while nothing was drawn: it is not taken up where it failed.
    expect(run.at()).toBeCloseTo(1.7);
    expect(run.notify).toHaveBeenLastCalledWith([]);
    // The editor heard of no failure, and went on giving states.
    expect(run.problems.filter((problem) => problem !== null)).toEqual([]);
  });

  it("today: is not tried again once nothing moves, until the next state", async () => {
    const run = await showRun(carriage, loading);
    run.play(1.5);
    const drawnMidway = run.at();

    // The move ends while no draw works, the run paused.
    drawFailure = new Error("A 3D scene needs WebGL.");
    run.pause();
    run.wait(0.6);
    expect(run.atRest()).toBe(true);
    drawFailure = null;
    const draws = draw.mock.calls.length;

    // WebGL is back, and nothing asks the picture to draw: the canvas keeps
    // the carriage half way, under the notice.
    run.wait(1);
    expect(draw.mock.calls).toHaveLength(draws);
    expect(run.at()).toBe(drawnMidway);
    expect(run.notify).toHaveBeenLastCalledWith([
      { message: "A 3D scene needs WebGL." },
    ]);

    // The next firing draws again.
    run.play(0.5);
    run.wait(oneFrame);
    expect(run.notify).toHaveBeenLastCalledWith([]);
    expect(run.at()).toBeGreaterThan(4);
  });
});

describe("a run whose state changes between two firings, today", () => {
  it("draws a value that changes with time behind the state, by the 0.6 s of a move the code says nothing about", async () => {
    const run = await showRun(gauge(), filling);

    run.play(3);

    // Every frame of play gave the picture a state to follow, and each
    // one became a move of 0.6 s of its own behind the ones before.
    expect(run.given.filter(({ settle }) => !settle)).toHaveLength(120);
    expect(run.viewedTime()).toBe(3);
    // A frame short of 0.6 s of the run behind.
    expect(3 - run.at()).toBeCloseTo(0.575, 2);
  });

  it("is behind in time of the run, so by less on the page at ten times the speed", async () => {
    const run = await showRun(gauge(), filling, { speed: 10 });

    run.play(0.6);

    expect(run.viewedTime()).toBe(6);
    // Between one and two of its frames, which are 0.25 s of the run each.
    expect(6 - run.at()).toBeCloseTo(0.375, 2);
  });

  it("goes on moving for more than two seconds after a pause, ever slower", async () => {
    const run = await showRun(gauge(), filling);
    run.play(3);

    run.pause();

    // A second on, a tenth of a unit is still to cover.
    run.wait(1);
    expect(3 - run.at()).toBeCloseTo(0.1, 2);
    expect(run.atRest()).toBe(false);
    // The 24 moves that waited take 0.6 s over 24, then over 23, down to
    // the whole 0.6 s for the last one.
    expect(1 + run.secondsToRest()).toBe(2.25);
    expect(run.at()).toBe(3);
  });

  it("shows the state a scrub lands on in the next frame, whatever it crossed", async () => {
    const run = await showRun(gauge(), filling);
    run.play(3);

    run.scrub(3.2);
    run.wait(oneFrame);

    expect(run.given.at(-1)).toMatchObject({ cause: "scrub", settle: true });
    expect(run.at()).toBe(3.2);
    expect(run.atRest()).toBe(true);
  });

  it("draws the value where the state has it when the code gives its move no time", async () => {
    const run = await showRun(gauge("move={{ duration: 0 }}"), filling);

    run.play(3);

    expect(run.at()).toBe(3);
    expect(run.atRest()).toBe(true);
  });

  it("hurries the move of a firing with the states that follow it, though the code gives those no time", async () => {
    const run = await showRun(liftedGauge, fillingAndLoading);

    run.play(1.2);

    // The lift takes a second of the run by the code. Each frame after the
    // firing adds a state that waits behind it, and it is over in a fifth.
    expect(height).toBe(4);
    expect(run.at()).toBe(1.2);
  });

  it("shows a step to the next firing at once: the state at its time follows the firing and ends the move", async () => {
    const run = await showRun(liftedGauge, fillingAndLoading);
    run.play(0.5);
    const givenBefore = run.given.length;

    run.step(1);
    run.wait(oneFrame);

    expect(
      run.given
        .slice(givenBefore)
        .map(({ event, settle }) => [event?.index ?? null, settle]),
    ).toEqual([
      [1, false],
      [null, true],
    ]);
    expect(height).toBe(4);
    expect(run.atRest()).toBe(true);
  });
});
