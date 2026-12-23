import { describe, expect, it } from "vitest";

import { maxAnimatedFirings, planUpdates } from "./plan-updates";

import type { RunEvents, RunView, ShownState } from "./plan-updates";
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

/** What a picture shows: the state of `event`, which it drew the way to unless `atOnce`. */
const showing = (event: number, time: number, atOnce = false): ShownState => ({
  event,
  time,
  settled: atOnce,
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

  it("gives nothing while play or a reset keeps the view on one firing", () => {
    const shown = showing(3, 3);
    expect(planUpdates(shown, view(3.9, "playback"), run, true)).toEqual([]);
    expect(planUpdates(shown, view(3, "reset"), run, true)).toEqual([]);
  });

  it("ends what a picture still draws of the way to a firing when a scrub stays on it, once", () => {
    // A pause is such a scrub: it puts the view on the firing it last passed.
    expect(planUpdates(showing(3, 3), view(3, "scrub"), run, true)).toEqual([
      settled(3),
    ]);
    expect(
      planUpdates(showing(3, 3, true), view(3.4, "scrub"), run, true),
    ).toEqual([]);
  });

  it("gives every firing play passes, in order", () => {
    expect(
      planUpdates(showing(3, 3.9), view(6.2, "playback"), run, true),
    ).toEqual([animated(4), animated(5), animated(6)]);
  });

  it("shows where play landed when it passed more firings than a picture can draw", () => {
    const shown = showing(1, 1);
    expect(
      planUpdates(shown, view(1 + maxAnimatedFirings, "playback"), run, true),
    ).toHaveLength(maxAnimatedFirings);
    expect(
      planUpdates(shown, view(2 + maxAnimatedFirings, "playback"), run, true),
    ).toEqual([settled(2 + maxAnimatedFirings)]);
  });

  it("draws the way to the next event on a step", () => {
    expect(planUpdates(showing(3, 3), view(4, "step"), run, true)).toEqual([
      animated(4),
    ]);
  });

  it("shows where a scrub lands at once, whether it crossed one firing or several", () => {
    const shown = showing(3, 3);
    expect(planUpdates(shown, view(4.4, "scrub"), run, true)).toEqual([
      settled(4),
    ]);
    expect(planUpdates(shown, view(5.4, "scrub"), run, true)).toEqual([
      settled(5),
    ]);
  });

  it("shows a move back at once, whatever made it", () => {
    const shown = showing(5, 5);
    for (const movedBy of ["playback", "step", "scrub", "reset"] as const) {
      expect(planUpdates(shown, view(4, movedBy), run, true)).toEqual([
        settled(4),
      ]);
    }
  });

  it("shows the start at once on a stop", () => {
    expect(planUpdates(showing(5, 5.5), view(0, "reset"), run, true)).toEqual([
      settled(0),
    ]);
  });

  it("shows every state at once at the fastest speed", () => {
    expect(
      planUpdates(
        showing(3, 3),
        view(4, "playback", Number.POSITIVE_INFINITY),
        run,
        true,
      ),
    ).toEqual([settled(4)]);
  });

  it("shows every state at once for a user who switched animations off", () => {
    expect(planUpdates(showing(3, 3), view(4, "playback"), run, false)).toEqual(
      [settled(4)],
    );
    expect(planUpdates(showing(3, 3), view(4, "step"), run, false)).toEqual([
      settled(4),
    ]);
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
      planUpdates(showing(3, 3.2), view(3.3, "playback"), run, true),
    ).toEqual([{ at: "time", time: 3.3, settle: false }]);
  });

  it("gives nothing when the time did not move, but for a scrub that ends what is still drawn", () => {
    expect(
      planUpdates(showing(3, 3.2, true), view(3.2, "scrub"), run, true),
    ).toEqual([]);
    expect(planUpdates(showing(3, 3.2), view(3.2, "scrub"), run, true)).toEqual(
      [{ at: "time", time: 3.2, settle: true }],
    );
  });

  it("shows a time the view was put at, at once", () => {
    expect(planUpdates(showing(3, 3.2), view(3.7, "scrub"), run, true)).toEqual(
      [{ at: "time", time: 3.7, settle: true }],
    );
    expect(planUpdates(showing(3, 3.2), view(9.5, "scrub"), run, true)).toEqual(
      [{ at: "time", time: 9.5, settle: true }],
    );
  });

  it("gives each firing play passes, then the state at the viewed time", () => {
    expect(
      planUpdates(showing(3, 3.9), view(5.1, "playback"), run, true),
    ).toEqual([
      animated(4),
      animated(5),
      { at: "time", time: 5.1, settle: false },
    ]);
  });

  it("shows the state at once for a user who switched animations off", () => {
    expect(
      planUpdates(showing(3, 3.2), view(3.3, "playback"), run, false),
    ).toEqual([{ at: "time", time: 3.3, settle: true }]);
  });
});
