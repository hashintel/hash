import { describe, expect, it } from "vitest";

import { createRunFollower } from "./follow-run";
import { maxAnimatedFirings } from "./picture-driver";

import type { NetState } from "../net-state";
import type { PictureRun, RunView } from "./follow-run";
import type { PictureView } from "./picture-driver";

const stateAt = (count: number): NetState => ({
  ok: true,
  state: { places: { Dock: { count, tokens: [] } }, parameters: {} },
});

/** A run that fires `Load` once per second from second 1, its start being event 0. */
const runOf = (firings: number, continuous = false): PictureRun => {
  const eventAt = (time: number) =>
    Math.min(firings, Math.max(0, Math.floor(time)));
  return {
    continuous,
    eventAt,
    eventAfter: (index) => (index < firings ? index + 1 : null),
    firingOf: (index) =>
      index === 0 ? null : { time: index, transitions: ["Load"] },
    stateOf: stateAt,
    stateAt: (time) => stateAt(continuous ? time : eventAt(time)),
  };
};

const onTo = (time: number, actualSpeed = 1): RunView => ({
  time,
  actualSpeed,
  playState: "Playing",
  continues: true,
});
const putAt = (time: number): RunView => ({
  time,
  actualSpeed: 1,
  playState: "Paused",
  continues: false,
});

const countOf = (state: NetState) =>
  state.ok ? state.state.places.Dock?.count : state.message;

/** What is shown, in short: the state, and the firings that led there or `at once`. */
const inShort = (shown: PictureView | null) =>
  shown === null
    ? null
    : `${countOf(shown.state)} ${
        shown.firings === null
          ? "at once"
          : `after [${shown.firings
              .map((firing) => firing.state.places.Dock?.count)
              .join(" ")}]`
      }`;

/** Follows each view in turn. */
const follow = (
  run: PictureRun,
  views: readonly RunView[],
  animations = true,
) => {
  const follower = createRunFollower(run, animations);
  return views.map((view) => inShort(follower(view)));
};

describe("a discrete run", () => {
  const run = runOf(100);

  it("settles a forward step before the first play", () => {
    const follower = createRunFollower(run, true, false);
    follower({ ...putAt(0), playState: "Stopped" });
    expect(inShort(follower({ ...onTo(1), playState: "Stopped" }))).toBe(
      "1 at once",
    );
  });

  it("shows the first view at once, however the run came to it", () => {
    expect(follow(run, [onTo(3.5)])).toEqual(["3 at once"]);
  });

  it("gives every firing play passes, in order, and none between two of them", () => {
    expect(follow(run, [putAt(3), onTo(3.9), onTo(6.2)])).toEqual([
      "3 at once",
      "3 after []",
      "6 after [4 5 6]",
    ]);
  });

  it("gives each firing its time, its transitions and the state it left", () => {
    const follower = createRunFollower(run, true);
    follower(putAt(3));
    const shown = follower(onTo(4.5, 2));
    expect(shown).toMatchObject({
      time: 4.5,
      speed: 2,
      firings: [{ time: 4, transitions: ["Load"] }],
    });
    // The last firing left the state in view: one object for one state.
    expect(shown?.state.ok && shown.state.state).toBe(
      shown?.firings?.[0]?.state,
    );
  });

  it("keeps the state object for as long as the state is the same", () => {
    const follower = createRunFollower(run, true);
    const first = follower(putAt(3));
    expect(follower(onTo(3.5))?.state).toBe(first?.state);
    expect(follower(putAt(3.2))?.state).toBe(first?.state);
  });

  it("shows a scrub at once, over one firing, over many, and over none", () => {
    expect(follow(run, [putAt(3), putAt(4), putAt(9), putAt(9.5)])).toEqual([
      "3 at once",
      "4 at once",
      "9 at once",
      "9 at once",
    ]);
  });

  it("shows a move back at once, a step as well", () => {
    expect(follow(run, [putAt(5), onTo(4), putAt(0)])).toEqual([
      "5 at once",
      "4 at once",
      "0 at once",
    ]);
  });

  it("shows where play landed when it passed more firings than a picture can draw", () => {
    const most = 1 + maxAnimatedFirings;
    expect(follow(run, [putAt(1), onTo(most)]).at(-1)).toMatch(/after \[2 3 /u);
    expect(follow(run, [putAt(1), onTo(most + 1)]).at(-1)).toBe(
      `${most + 1} at once`,
    );
  });

  it("shows every state at once at the fastest speed, and with animations off", () => {
    expect(follow(run, [putAt(3), onTo(4, Number.POSITIVE_INFINITY)])).toEqual([
      "3 at once",
      "4 at once",
    ]);
    const follower = createRunFollower(run, false);
    follower(putAt(3));
    expect(follower(onTo(4))).toMatchObject({ firings: null, animated: false });
  });

  it("shows a state at once when one on the way to it cannot be read", () => {
    const holed: PictureRun = {
      ...run,
      stateOf: (index) =>
        index === 4
          ? { ok: false, message: "Too many tokens." }
          : stateAt(index),
    };
    expect(follow(holed, [putAt(3), onTo(5), onTo(6)])).toEqual([
      "3 at once",
      "5 at once",
      "6 after [6]",
    ]);
  });

  it("gives nothing for a view it already gave, nor for a run with no event yet", () => {
    const view = putAt(3);
    expect(follow(run, [view, view])).toEqual(["3 at once", null]);
    expect(follow({ ...run, eventAt: () => null }, [view])).toEqual([null]);
  });
});

describe("a continuous run", () => {
  const run = runOf(100, true);

  it("gives the state at the viewed time as play goes on between two firings", () => {
    expect(follow(run, [putAt(3), onTo(3.25), onTo(5.5)])).toEqual([
      "3 at once",
      "3.25 after []",
      "5.5 after [4 5]",
    ]);
  });

  it("shows a time the view was put at, at once", () => {
    expect(follow(run, [putAt(3.5), putAt(3.75)])).toEqual([
      "3.5 at once",
      "3.75 at once",
    ]);
  });
});
