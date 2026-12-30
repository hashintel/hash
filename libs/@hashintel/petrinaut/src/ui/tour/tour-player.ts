import { createReadableStore } from "@hashintel/petrinaut-core";

import type { ReadableStore, SelectionItem } from "@hashintel/petrinaut-core";

/**
 * How a step points at its objects:
 *
 * - `point`: a dot lands beside the first one;
 * - `surround`: one line runs around them all;
 * - `trace`: a dot passes over them in order, as tokens would.
 */
export type TourGesture = "point" | "surround" | "trace";

export interface TourStep {
  /** Plain text, shown as it is. */
  readonly text: string;
  /** The objects the text is about. None for a step about the whole net. */
  readonly items: readonly SelectionItem[];
  /** `point` when left out. */
  readonly gesture?: TourGesture;
}

/** A net explained in steps, each about some of its objects. */
export interface Tour {
  readonly title: string;
  readonly steps: readonly TourStep[];
  /** The index of the step to start at, the first when left out. */
  readonly startAt?: number;
}

export interface RunningTour {
  /** New for each start of a tour. */
  readonly key: string;
  /** The id of the plugin that started it. */
  readonly startedBy?: string;
  /** A copy, new for each start. */
  readonly tour: Tour;
  readonly step: TourStep;
  readonly index: number;
}

/** Runs one tour at a time. It holds which step shows, and draws nothing. */
export interface TourPlayer {
  readonly running: ReadableStore<RunningTour | null>;
  /**
   * Starts a tour in place of the running one, and returns it at its first
   * step. A tour without the step it starts at does not start.
   *
   * `goBack` takes the person back to where the tour found them. It runs when
   * no tour follows. A tour started without one keeps that of the tour it
   * replaces.
   */
  readonly start: (
    tour: Tour,
    options?: { readonly startedBy?: string; readonly goBack?: () => void },
  ) => RunningTour | null;
  /** Shows a step of the running tour. An index it does not have changes nothing. */
  readonly goTo: (index: number) => void;
  readonly end: () => void;
  /** Ends the tour and leaves the person where they are, for a document that closes. */
  readonly abandon: () => void;
}

/** The step a tour starts at, if it has it. */
export const firstStepOf = ({
  steps,
  startAt = 0,
}: Tour): TourStep | undefined => steps[startAt];

export const createTourPlayer = (): TourPlayer => {
  const running = createReadableStore<RunningTour | null>(null);
  let goBack: (() => void) | undefined;
  let starts = 0;

  return {
    running,
    start: (tour, { startedBy, goBack: back } = {}) => {
      const step = firstStepOf(tour);
      if (step === undefined) {
        return null;
      }
      starts += 1;
      goBack = back ?? goBack;
      const started: RunningTour = {
        key: `tour:${starts}`,
        startedBy,
        tour: { ...tour },
        step,
        index: tour.startAt ?? 0,
      };
      running.set(started);

      return started;
    },
    goTo: (index) => {
      const current = running.get();
      const step = current?.tour.steps[index];
      if (current && step) {
        running.set({ ...current, step, index });
      }
    },
    end: () => {
      running.set(null);
      // A subscriber may start a tour in reply, which then goes back in the
      // place of this one.
      if (running.get() === null) {
        const back = goBack;
        goBack = undefined;
        back?.();
      }
    },
    abandon: () => {
      goBack = undefined;
      running.set(null);
    },
  };
};
