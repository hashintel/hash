/**
 * What a picture is shown as the view of a run moves: the state in view, and
 * the firings that led to it, or that the view was put there.
 */
import { maxAnimatedFirings } from "./picture-driver";

import type { VisualizerFiring } from "../../plugins/plugin-visualizer";
import type { NetState } from "../net-state";
import type { PictureView } from "./picture-driver";
import type { EventPlaybackSnapshot } from "@hashintel/petrinaut-core";

/** A run as the picture of one of its nets is shown it. */
export interface PictureRun {
  /** Whether the state changes between two firings, as a net with dynamics does. */
  readonly continuous: boolean;
  /**
   * The index of the last firing at or before `time`, the start of the run
   * counting as one. `null` while the run holds no event.
   */
  eventAt(time: number): number | null;
  /** The index of the first firing after event `index`, or `null`. */
  eventAfter(index: number): number | null;
  /** The firing event `index` was, or `null` for the start of the run. */
  firingOf(index: number): Omit<VisualizerFiring, "state"> | null;
  /** The state event `index` left, or `null` when the run no longer holds it. */
  stateOf(index: number): NetState | null;
  /** The state at `time`, or `null` when the run does not cover it. */
  stateAt(time: number): NetState | null;
}

/** Where the view of a run is, and whether it went on to there. */
export type RunView = Pick<
  EventPlaybackSnapshot,
  "time" | "actualSpeed" | "continues" | "playState"
>;

/**
 * The firings after event `from` up to `to`, each with the state it left.
 * `null` when there are too many, or when one of the states cannot be read.
 */
const readFirings = (
  run: PictureRun,
  from: number,
  to: number,
): VisualizerFiring[] | null => {
  const indexes: number[] = [];
  let next = run.eventAfter(from);
  while (next !== null && next <= to) {
    if (indexes.length === maxAnimatedFirings) {
      return null;
    }
    indexes.push(next);
    next = run.eventAfter(next);
  }

  const firings: VisualizerFiring[] = [];
  for (const index of indexes) {
    const firing = run.firingOf(index);
    const left = run.stateOf(index);
    if (firing === null || !left?.ok) {
      return null;
    }
    firings.push({ ...firing, state: left.state });
  }
  return firings;
};

/**
 * Follows the view of `run`. The answer takes each view in turn and gives
 * what to show for it, or `null` when the picture already shows it.
 *
 * `animations` is whether the person wants to see them.
 */
export const createRunFollower = (
  run: PictureRun,
  animations: boolean,
  animateSteps = true,
): ((view: RunView) => PictureView | null) => {
  let shown: { view: RunView; event: number; state: NetState } | null = null;

  return (view) => {
    const event = run.eventAt(view.time);
    if (event === null || (shown?.view === view && shown.event === event)) {
      return null;
    }
    const animated = animations && Number.isFinite(view.actualSpeed);
    // The last tick can pause the run. A speed change at that same
    // position must let the final move finish.
    const pausedStep =
      shown !== null &&
      shown.view.playState !== "Playing" &&
      view.playState !== "Playing" &&
      (view.time !== shown.view.time || event !== shown.event);
    const goesOn =
      shown !== null &&
      animated &&
      view.continues &&
      (animateSteps || !pausedStep) &&
      event >= shown.event &&
      view.time >= shown.view.time;
    const firings =
      shown !== null && goesOn ? readFirings(run, shown.event, event) : null;

    /** The state is the same object for as long as it is the same state. */
    const readState = (): NetState | null => {
      if (run.continuous) {
        return shown?.event === event && shown.view.time === view.time
          ? shown.state
          : run.stateAt(view.time);
      }
      if (shown?.event === event) {
        return shown.state;
      }
      const last = firings?.at(-1);
      return last ? { ok: true, state: last.state } : run.stateOf(event);
    };
    const state = readState();
    if (state === null) {
      return null;
    }
    shown = { view, event, state };
    // A picture's moves go at the speed play goes, slowed or not.
    return {
      state,
      time: view.time,
      speed: view.actualSpeed,
      firings,
      animated,
    };
  };
};
