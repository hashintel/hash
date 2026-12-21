import { describe, expect, it } from "vitest";

import { maxAnimatedFirings, planUpdates } from "./plan-updates";

import type { RunEvents, RunView } from "./plan-updates";
import type { PlaybackMove } from "@hashintel/petrinaut-core";

/** A run with one firing per second from second 1, its start being event 0. */
const runOf = (firings: number, continuous = false): RunEvents => ({
  continuous,
  eventAt: (time) => Math.min(firings, Math.max(0, Math.floor(time))),
  eventAfter: (index) => (index < firings ? index + 1 : null),
});

const view = (time: number, movedBy: PlaybackMove, speed = 1): RunView => ({
  time,
  movedBy,
  speed,
});

const settled = (index: number) => ({ at: "event", index, settle: true });
const animated = (index: number) => ({ at: "event", index, settle: false });

describe("a discrete run", () => {
  const run = runOf(100);

  it("gives a picture that shows nothing the state the view is on, at once", () => {
    expect(planUpdates(null, view(3.5, "playback"), run, true)).toEqual([
      settled(3),
    ]);
  });

  it("gives nothing while the view stays on one firing", () => {
    const shown = { event: 3, time: 3 };
    expect(planUpdates(shown, view(3.9, "playback"), run, true)).toEqual([]);
    // A pause puts the view on the firing it last passed.
    expect(planUpdates(shown, view(3, "scrub"), run, true)).toEqual([]);
    expect(planUpdates(shown, view(3, "reset"), run, true)).toEqual([]);
  });

  it("gives every firing play passes, in order", () => {
    expect(
      planUpdates({ event: 3, time: 3.9 }, view(6.2, "playback"), run, true),
    ).toEqual([animated(4), animated(5), animated(6)]);
  });

  it("shows where play landed when it passed more firings than a picture can draw", () => {
    const shown = { event: 1, time: 1 };
    expect(
      planUpdates(shown, view(1 + maxAnimatedFirings, "playback"), run, true),
    ).toHaveLength(maxAnimatedFirings);
    expect(
      planUpdates(shown, view(2 + maxAnimatedFirings, "playback"), run, true),
    ).toEqual([settled(2 + maxAnimatedFirings)]);
  });

  it("draws the way to the next event on a step", () => {
    expect(
      planUpdates({ event: 3, time: 3 }, view(4, "step"), run, true),
    ).toEqual([animated(4)]);
  });

  it("draws the way through a scrub that crosses one firing, and shows the others at once", () => {
    const shown = { event: 3, time: 3 };
    expect(planUpdates(shown, view(4.4, "scrub"), run, true)).toEqual([
      animated(4),
    ]);
    expect(planUpdates(shown, view(5.4, "scrub"), run, true)).toEqual([
      settled(5),
    ]);
  });

  it("shows a move back at once, whatever made it", () => {
    const shown = { event: 5, time: 5 };
    for (const movedBy of ["playback", "step", "scrub", "reset"] as const) {
      expect(planUpdates(shown, view(4, movedBy), run, true)).toEqual([
        settled(4),
      ]);
    }
  });

  it("shows the start at once on a stop", () => {
    expect(
      planUpdates({ event: 5, time: 5.5 }, view(0, "reset"), run, true),
    ).toEqual([settled(0)]);
  });

  it("shows every state at once at the fastest speed", () => {
    expect(
      planUpdates(
        { event: 3, time: 3 },
        view(4, "playback", Number.POSITIVE_INFINITY),
        run,
        true,
      ),
    ).toEqual([settled(4)]);
  });

  it("shows every state at once for a user who switched animations off", () => {
    expect(
      planUpdates({ event: 3, time: 3 }, view(4, "playback"), run, false),
    ).toEqual([settled(4)]);
    expect(
      planUpdates({ event: 3, time: 3 }, view(4, "step"), run, false),
    ).toEqual([settled(4)]);
  });

  it("gives nothing for a run that holds no event yet", () => {
    const empty: RunEvents = {
      continuous: false,
      eventAt: () => null,
      eventAfter: () => null,
    };
    expect(planUpdates(null, view(0, "reset"), empty, true)).toEqual([]);
  });
});

describe("a continuous run", () => {
  const run = runOf(100, true);

  it("gives the state at the viewed time as play goes on between two firings", () => {
    expect(
      planUpdates({ event: 3, time: 3.2 }, view(3.3, "playback"), run, true),
    ).toEqual([{ at: "time", time: 3.3, settle: false }]);
  });

  it("gives nothing when the time did not move", () => {
    expect(
      planUpdates({ event: 3, time: 3.2 }, view(3.2, "scrub"), run, true),
    ).toEqual([]);
  });

  it("shows a time the view was put at, at once", () => {
    expect(
      planUpdates({ event: 3, time: 3.2 }, view(3.7, "scrub"), run, true),
    ).toEqual([{ at: "time", time: 3.7, settle: true }]);
    expect(
      planUpdates({ event: 3, time: 3.2 }, view(9.5, "scrub"), run, true),
    ).toEqual([{ at: "time", time: 9.5, settle: true }]);
  });

  it("gives each firing play passes, then the state at the viewed time", () => {
    expect(
      planUpdates({ event: 3, time: 3.9 }, view(5.1, "playback"), run, true),
    ).toEqual([
      animated(4),
      animated(5),
      { at: "time", time: 5.1, settle: false },
    ]);
  });

  it("shows the state at once for a user who switched animations off", () => {
    expect(
      planUpdates({ event: 3, time: 3.2 }, view(3.3, "playback"), run, false),
    ).toEqual([{ at: "time", time: 3.3, settle: true }]);
  });
});
