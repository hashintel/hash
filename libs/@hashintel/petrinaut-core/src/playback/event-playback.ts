import { createReadableStore } from "../store";
import { limitedAdvance, limitedSpeed } from "./speed-limit";

import type { ReadableStore } from "../store";
import type {
  ComputePlayMode,
  PlaybackSpeed,
  PlaybackState,
  PlayMode,
} from "./playback";
import type { FindSpeedLimitSpans } from "./speed-limit";

/**
 * Playback over an event trace holds a simulation time rather than a frame
 * index: any time the trace covers can be viewed, not only the recorded
 * events.
 */
export type EventPlaybackSnapshot = {
  playState: PlaybackState;
  /** The viewed simulation time, in seconds. */
  time: number;
  /** The speed the person chose. */
  speed: PlaybackSpeed;
  /**
   * How fast play goes now, in simulated seconds per second: `speed`, or
   * less while a speed limit slows it.
   */
  actualSpeed: number;
  mode: PlayMode;
  /**
   * Whether `time` goes on from the one viewed before it, by play or by a
   * step to the event beside it. `false` for a time the view was put at: by
   * a scrub, a pause, a stop, or a new run.
   */
  continues: boolean;
};

export type EventTickInput = {
  /** Current high-resolution timestamp (ms), e.g. from `performance.now()`. */
  currentTime: number;
  /** Simulation time the trace covers; playback never moves past it. */
  coveredTime: number;
  /** True once the run has finished computing (complete or error). */
  simulationDone: boolean;
  /**
   * The stretches of the run that play crosses slowly. Without it, or at the
   * Max speed, play goes at the chosen speed.
   */
  speedLimits?: FindSpeedLimitSpans;
};

export type EventTickResult = {
  time: number;
  advanced: boolean;
  /** True when the tick reached the covered time. */
  reachedEnd: boolean;
};

export interface EventPlayback {
  readonly state: ReadableStore<EventPlaybackSnapshot>;

  play(this: void): void;
  pause(this: void): void;
  stop(this: void): void;

  /** Views `time`, clamped to what the trace covers. */
  setTime(this: void, time: number, coveredTime: number): void;
  /** Views the event beside the one viewed, which is at `time`. */
  stepTo(this: void, time: number, coveredTime: number): void;
  setSpeed(this: void, speed: PlaybackSpeed): void;
  setMode(this: void, mode: PlayMode): void;

  /**
   * Advances the viewed time by the wall-clock time since the previous tick,
   * scaled by the speed; the caller drives it from `requestAnimationFrame`.
   */
  tick(this: void, input: EventTickInput): EventTickResult;

  /** Forgets the previous tick, so resuming does not jump. */
  resetTiming(this: void): void;

  dispose(this: void): void;
}

/**
 * How far ahead of the viewed time, in simulated seconds, each compute mode
 * asks the worker to run. The buffer mode keeps a short lead so pausing
 * wastes little; the max mode never holds the worker back.
 */
export const EVENT_PLAY_MODE_LEAD: Record<ComputePlayMode, number> = {
  computeBuffer: 2,
  computeMax: Number.POSITIVE_INFINITY,
};

const DEFAULT_SNAPSHOT: EventPlaybackSnapshot = {
  playState: "Stopped",
  time: 0,
  speed: 1,
  actualSpeed: 1,
  mode: "computeBuffer",
  continues: false,
};

export function createEventPlayback(
  initial?: Partial<EventPlaybackSnapshot>,
): EventPlayback {
  const store = createReadableStore<EventPlaybackSnapshot>({
    ...DEFAULT_SNAPSHOT,
    ...initial,
    actualSpeed: initial?.speed ?? DEFAULT_SNAPSHOT.speed,
  });
  const update = (
    next: (previous: EventPlaybackSnapshot) => EventPlaybackSnapshot,
  ) => store.set(next(store.get()));
  let lastTickTime: number | null = null;
  let disposed = false;

  const view = (time: number, coveredTime: number, continues: boolean) => {
    if (disposed) {
      return;
    }
    const clamped = Math.max(0, Math.min(time, coveredTime));
    // While playing, the next tick works the speed out again; otherwise no
    // limit holds the view back.
    update((prev) => ({
      ...prev,
      time: clamped,
      continues,
      actualSpeed: prev.playState === "Playing" ? prev.actualSpeed : prev.speed,
    }));
  };

  return {
    state: store,

    play() {
      if (disposed) {
        return;
      }
      lastTickTime = null;
      update((prev) => ({ ...prev, playState: "Playing" }));
    },

    pause() {
      if (disposed) {
        return;
      }
      update((prev) => ({
        ...prev,
        playState: "Paused",
        actualSpeed: prev.speed,
      }));
    },

    stop() {
      if (disposed) {
        return;
      }
      lastTickTime = null;
      update((prev) => ({
        ...prev,
        playState: "Stopped",
        time: 0,
        actualSpeed: prev.speed,
        continues: false,
      }));
    },

    setTime: (time, coveredTime) => view(time, coveredTime, false),
    stepTo: (time, coveredTime) => view(time, coveredTime, true),

    setSpeed(speed) {
      if (disposed) {
        return;
      }
      // Play slowed by a limit stays slowed until the next tick works it out
      // again: a picture that draws before that tick must not jump ahead.
      update((prev) => ({
        ...prev,
        speed,
        actualSpeed:
          prev.actualSpeed < prev.speed
            ? Math.min(speed, prev.actualSpeed)
            : speed,
      }));
    },

    setMode(mode) {
      if (disposed) {
        return;
      }
      update((prev) => ({ ...prev, mode }));
    },

    resetTiming() {
      lastTickTime = null;
    },

    tick({ currentTime, coveredTime, simulationDone, speedLimits }) {
      const snapshot = store.get();
      const previousTime = lastTickTime ?? currentTime;
      lastTickTime = currentTime;

      if (disposed || snapshot.playState !== "Playing") {
        return {
          time: snapshot.time,
          advanced: false,
          reachedEnd: snapshot.time >= coveredTime,
        };
      }

      const wallSeconds = (currentTime - previousTime) / 1000;
      const elapsedSeconds =
        snapshot.speed === Number.POSITIVE_INFINITY
          ? Number.POSITIVE_INFINITY
          : speedLimits
            ? limitedAdvance(
                snapshot.time,
                snapshot.speed,
                wallSeconds,
                speedLimits,
              )
            : wallSeconds * snapshot.speed;
      const time = Math.min(snapshot.time + elapsedSeconds, coveredTime);
      // What a picture moves at until the next tick.
      const actualSpeed = speedLimits
        ? limitedSpeed(time, snapshot.speed, speedLimits)
        : snapshot.speed;
      const reachedEnd = time >= coveredTime;
      // At the end of what is computed, playback holds: it resumes on its own
      // when the trace grows, and pauses for good once the run is over.
      const playState =
        reachedEnd && (simulationDone || snapshot.mode === "viewOnly")
          ? "Paused"
          : snapshot.playState;

      update((prev) =>
        prev.time === time &&
        prev.playState === playState &&
        prev.actualSpeed === actualSpeed
          ? prev
          : {
              ...prev,
              time,
              playState,
              actualSpeed,
              continues: prev.time === time ? prev.continues : true,
            },
      );

      return { time, advanced: time !== snapshot.time, reachedEnd };
    },

    dispose() {
      disposed = true;
      lastTickTime = null;
    },
  };
}
