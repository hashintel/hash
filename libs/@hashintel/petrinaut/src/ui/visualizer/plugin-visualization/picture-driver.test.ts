import { describe, expect, it, vi } from "vitest";

import { createPictureDriver } from "./picture-driver";

import type {
  VisualizerPicture,
  VisualizerSurfaceSize,
  VisualizerUpdate,
} from "../../plugins/plugin-visualizer";
import type { NetState } from "../net-state";
import type { PictureProblem, PictureRun } from "./picture-driver";
import type { RunView } from "./plan-updates";
import type { PlaybackMove } from "@hashintel/petrinaut-core";

/** The state event `index` left: `index` tokens in the one place. */
const stateOf = (index: number): NetState => ({
  ok: true,
  places: { Dock: { count: index, tokens: [] } },
  parameters: {},
});

/** A discrete run that fires `Load` once per second from second 1. */
const run: PictureRun = {
  continuous: false,
  eventAt: (time) => Math.max(0, Math.floor(time)),
  eventAfter: (index) => index + 1,
  timeOf: (index) => index,
  firingOf: (index) =>
    index === 0 ? null : { index, time: index, transitions: ["Load"] },
  stateOf,
  stateAt: (time) => stateOf(Math.floor(time)),
};

const view = (time: number, movedBy: PlaybackMove, speed = 1): RunView => ({
  time,
  movedBy,
  speed,
});

const small: VisualizerSurfaceSize = { width: 320, height: 200, pixelRatio: 2 };
const large: VisualizerSurfaceSize = { width: 640, height: 400, pixelRatio: 2 };

/**
 * A picture that writes down what it is called with, and its driver. The
 * driver has the size of the canvas, unless `sized` is `false`.
 */
const recorder = ({ sized = true } = {}) => {
  const calls: string[] = [];
  const updates: VisualizerUpdate[] = [];
  const picture: VisualizerPicture = {
    load: (program) => calls.push(`load ${String(program)}`),
    update: (update) => {
      updates.push(update);
      calls.push(
        `${update.cause} ${update.places.Dock?.count}${update.settle ? " at once" : ""}`,
      );
    },
    resize: ({ width, height }) => calls.push(`resize ${width}x${height}`),
    dispose: () => calls.push("dispose"),
  };
  const problems: (PictureProblem | null)[] = [];
  const driver = createPictureDriver(
    ({ width, height }) => {
      calls.push(`mount ${width}x${height}`);
      return picture;
    },
    (problem) => problems.push(problem),
  );
  if (sized) {
    driver.resize(small);
  }
  return { calls, updates, problems, driver, picture };
};

describe("createPictureDriver", () => {
  it("starts the picture once it has a size and a program, at the size it has then", () => {
    const sizedFirst = recorder({ sized: false });
    sizedFirst.driver.resize(small);
    sizedFirst.driver.resize(large);
    expect(sizedFirst.calls).toEqual([]);
    sizedFirst.driver.load("a");
    expect(sizedFirst.calls).toEqual(["mount 640x400", "load a"]);

    const programFirst = recorder({ sized: false });
    programFirst.driver.load("a");
    expect(programFirst.calls).toEqual([]);
    programFirst.driver.resize(small);
    expect(programFirst.calls).toEqual(["mount 320x200", "load a"]);
  });

  it("gives the program before the first state, whichever is known first", () => {
    const first = recorder();
    first.driver.load("a");
    first.driver.follow(run, view(2.5, "playback"), true);
    expect(first.calls).toEqual([
      "mount 320x200",
      "load a",
      "playback 2 at once",
    ]);

    const second = recorder();
    second.driver.follow(run, view(2.5, "playback"), true);
    expect(second.calls).toEqual([]);
    second.driver.load("a");
    expect(second.calls).toEqual([
      "mount 320x200",
      "load a",
      "playback 2 at once",
    ]);

    const third = recorder({ sized: false });
    third.driver.rest(stateOf(4));
    third.driver.load("a");
    third.driver.resize(small);
    expect(third.calls).toEqual(["mount 320x200", "load a", "edit 4 at once"]);
  });

  it("gives each firing play passes, with the firing and the speed", () => {
    const { driver, calls, updates } = recorder();
    driver.load("a");
    driver.follow(run, view(0, "reset"), true);
    driver.moved(view(0.5, "playback", 2));
    driver.moved(view(2.2, "playback", 2));

    expect(calls.slice(2)).toEqual([
      "reset 0 at once",
      "playback 1",
      "playback 2",
    ]);
    expect(
      updates.map(({ event, time, speed }) => ({ event, time, speed })),
    ).toEqual([
      { event: null, time: 0, speed: 1 },
      {
        event: { index: 1, time: 1, transitions: ["Load"] },
        time: 1,
        speed: 2,
      },
      {
        event: { index: 2, time: 2, transitions: ["Load"] },
        time: 2,
        speed: 2,
      },
    ]);
  });

  it("shows where a scrub lands at once, and the way through a step", () => {
    const { driver, calls } = recorder();
    driver.load("a");
    driver.follow(run, view(1, "scrub"), true);
    driver.moved(view(7, "scrub"));
    driver.moved(view(8, "step"));
    driver.moved(view(7, "step"));

    expect(calls.slice(2)).toEqual([
      "scrub 1 at once",
      "scrub 7 at once",
      "step 8",
      "step 7 at once",
    ]);
  });

  it("gives the state in view again, at once, for a scrub or a pause that stays on a firing play drew the way to", () => {
    const { driver, calls } = recorder();
    driver.load("a");
    driver.follow(run, view(0, "reset"), true);
    driver.moved(view(1.5, "playback"));
    // A pause puts the view on the firing it last passed, as a scrub does.
    driver.moved(view(1, "scrub"));
    driver.moved(view(1.2, "scrub"));
    driver.moved(view(1.6, "playback"));

    expect(calls.slice(2)).toEqual([
      "reset 0 at once",
      "playback 1",
      "scrub 1 at once",
    ]);
  });

  it("gives the state in view again, at once, when the code compiles anew", () => {
    const { driver, calls } = recorder();
    driver.load("a");
    driver.follow(run, view(0, "reset"), true);
    driver.moved(view(3.5, "playback"));
    driver.load("b");
    // The picture goes on from the state it was given again.
    driver.moved(view(4.5, "playback"));

    expect(calls.slice(-3)).toEqual(["load b", "edit 3 at once", "playback 4"]);
    // One picture drew both programs.
    expect(calls.filter((call) => call.startsWith("mount"))).toHaveLength(1);
  });

  it("shows a state at rest at once, each time it is given", () => {
    const { driver, calls, updates } = recorder();
    driver.load("a");
    driver.rest(stateOf(2));
    driver.rest(stateOf(5));
    driver.load("b");

    expect(calls.slice(2)).toEqual([
      "edit 2 at once",
      "edit 5 at once",
      "load b",
      "edit 5 at once",
    ]);
    expect(updates[0]).toMatchObject({ event: null, time: 0, speed: 1 });
  });

  it("starts a run over from a state at rest", () => {
    const { driver, calls } = recorder();
    driver.load("a");
    driver.rest(stateOf(9));
    driver.follow(run, view(0, "reset"), true);
    driver.moved(view(1, "playback"));
    // The view of a run that is no longer followed says nothing.
    driver.rest(stateOf(9));
    driver.moved(view(2, "playback"));

    expect(calls.slice(2)).toEqual([
      "edit 9 at once",
      "reset 0 at once",
      "playback 1",
      "edit 9 at once",
    ]);
  });

  it("reports a state that cannot be handed over, and the next one that can", () => {
    const { driver, calls, problems } = recorder();
    driver.load("a");
    driver.rest({ ok: false, message: "Dock holds too many tokens." });
    expect(calls).toEqual(["mount 320x200", "load a"]);
    expect(problems).toEqual([
      { kind: "state", message: "Dock holds too many tokens." },
    ]);

    driver.rest(stateOf(1));
    expect(problems.at(-1)).toBeNull();
  });

  it("stops calling a picture that threw until it gets another program", () => {
    const { driver, calls, problems, picture } = recorder();
    const error = new Error("no context");
    vi.spyOn(picture, "update").mockImplementationOnce(() => {
      throw error;
    });
    driver.load("a");
    driver.follow(run, view(0, "reset"), true);
    driver.moved(view(1, "playback"));
    driver.resize(large);

    expect(calls).toEqual(["mount 320x200", "load a"]);
    expect(problems).toEqual([{ kind: "plugin", error }]);

    driver.load("b");
    expect(calls.slice(2)).toEqual(["load b", "edit 1 at once"]);
    expect(problems.at(-1)).toBeNull();
  });

  it("reports a picture that cannot start, and tries again with the next program", () => {
    const error = new Error("no WebGL");
    const load = vi.fn();
    const update = vi.fn();
    const started: VisualizerPicture = {
      load,
      update,
      resize: vi.fn(),
      dispose: vi.fn(),
    };
    const mount = vi
      .fn<() => VisualizerPicture>()
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockReturnValue(started);
    const problems: (PictureProblem | null)[] = [];
    const driver = createPictureDriver(mount, (problem) =>
      problems.push(problem),
    );
    driver.resize(small);

    driver.load("a");
    driver.rest(stateOf(1));
    driver.resize(large);
    expect(problems).toEqual([{ kind: "plugin", error }]);
    expect(mount).toHaveBeenCalledTimes(1);

    driver.load("b");
    expect(mount).toHaveBeenLastCalledWith(large);
    expect(load).toHaveBeenCalledWith("b");
    expect(update).toHaveBeenCalledTimes(1);
    expect(problems.at(-1)).toBeNull();
  });

  it("passes on a new size, and calls nothing once it is disposed of", () => {
    const { driver, calls } = recorder();
    driver.load("a");
    driver.resize(large);
    driver.dispose();
    driver.rest(stateOf(1));
    driver.load("b");
    driver.resize(small);

    expect(calls).toEqual([
      "mount 320x200",
      "load a",
      "resize 640x400",
      "dispose",
    ]);
  });

  it("reports a picture that throws as it is disposed of", () => {
    const { driver, problems, picture } = recorder();
    const error = new Error("lost context");
    vi.spyOn(picture, "dispose").mockImplementationOnce(() => {
      throw error;
    });
    driver.load("a");

    expect(() => driver.dispose()).not.toThrow();
    expect(problems.at(-1)).toEqual({ kind: "plugin", error });
  });
});
