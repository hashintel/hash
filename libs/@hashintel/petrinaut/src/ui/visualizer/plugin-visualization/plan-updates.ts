/**
 * Which states a picture is given when the view of a run moves, and which of
 * them it shows at once.
 *
 * A picture is given every firing play passes, in order, so it can draw the
 * way from each state to the next. A view that is put somewhere by a scrub,
 * back, or far ahead, gets the one state it lands on, to show at once.
 */

import type { PlaybackMove } from "@hashintel/petrinaut-core";

/** The events of a run, as the plan walks them. */
export interface RunEvents {
  /** Whether the state changes between two firings, as a net with dynamics does. */
  readonly continuous: boolean;
  /**
   * The index of the last firing at or before `time`, the start of the run
   * counting as one. `null` while the run holds no event.
   */
  eventAt(time: number): number | null;
  /** The index of the first firing after event `index`, or `null`. */
  eventAfter(index: number): number | null;
}

/** Where the view of a run is, and what put it there. */
export interface RunView {
  readonly time: number;
  readonly movedBy: PlaybackMove;
  readonly speed: number;
}

/** The state a picture was last given. */
export interface ShownState {
  /** The firing whose state it was, or the last one before its time. */
  readonly event: number;
  readonly time: number;
  /** Whether it was shown at once: the picture draws nothing of the way to it. */
  readonly settled: boolean;
}

/** One state to give a picture. */
export type PlannedUpdate =
  /** The state event `index` left. */
  | { readonly at: "event"; readonly index: number; readonly settle: boolean }
  /** The state at `time`, between two events. */
  | { readonly at: "time"; readonly time: number; readonly settle: boolean };

/**
 * The most firings one move of the view animates. A tab that was away, or
 * play at a high speed, passes more than a picture can draw the way through:
 * it then shows where the view landed.
 */
export const maxAnimatedFirings = 32;

/** The firings after `from` up to `to`, or `null` when there are more than `limit`. */
const firingsBetween = (
  run: RunEvents,
  from: number,
  to: number,
  limit: number,
): number[] | null => {
  const firings: number[] = [];
  let next = run.eventAfter(from);
  while (next !== null && next <= to) {
    if (firings.length === limit) {
      return null;
    }
    firings.push(next);
    next = run.eventAfter(next);
  }
  return firings;
};

/**
 * The states to give a picture that shows `shown`, now that the view of
 * `run` is at `view`. `shown` is `null` for a picture that shows nothing of
 * the run yet. Empty when the picture already shows what the view is on.
 *
 * `animate` is the user's choice to see animations.
 */
export const planUpdates = (
  shown: ShownState | null,
  view: RunView,
  run: RunEvents,
  animate: boolean,
): PlannedUpdate[] => {
  const target = run.eventAt(view.time);
  if (target === null) {
    return [];
  }
  /** The state the view is on, shown at once. */
  const landing: PlannedUpdate = run.continuous
    ? { at: "time", time: view.time, settle: true }
    : { at: "event", index: target, settle: true };

  if (shown === null) {
    return [landing];
  }
  if (target === shown.event) {
    // A discrete run holds nothing between two firings: play that stays on
    // one leaves the picture to finish what it draws. A scrub ends that, and
    // so does a pause, which puts the view where it rests as a scrub does:
    // the picture is given the state again, once, to show at once.
    if (!run.continuous || view.time === shown.time) {
      return view.movedBy === "scrub" && !shown.settled ? [landing] : [];
    }
    return view.movedBy === "playback" && animate
      ? [{ at: "time", time: view.time, settle: false }]
      : [landing];
  }
  if (
    !animate ||
    !Number.isFinite(view.speed) ||
    view.movedBy === "reset" ||
    view.movedBy === "scrub" ||
    target < shown.event
  ) {
    return [landing];
  }
  // Play draws the way through every firing it passes, and a step the way
  // to the next event.
  const firings = firingsBetween(
    run,
    shown.event,
    target,
    view.movedBy === "playback" ? maxAnimatedFirings : 1,
  );
  if (firings === null) {
    return [landing];
  }
  const updates: PlannedUpdate[] = firings.map((index) => ({
    at: "event",
    index,
    settle: false,
  }));
  if (run.continuous) {
    // The state went on changing after the last firing.
    updates.push({
      at: "time",
      time: view.time,
      settle: view.movedBy !== "playback",
    });
  }
  return updates;
};
