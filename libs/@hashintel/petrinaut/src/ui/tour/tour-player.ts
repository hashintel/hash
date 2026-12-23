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
  /** Called with the index of each step as it shows, and with `null` when the tour ends. */
  readonly onStepChange?: (index: number | null) => void;
}

export interface RunningTour {
  readonly tour: Tour;
  readonly step: TourStep;
  readonly index: number;
}

/** Runs one tour at a time. It holds which step shows, and draws nothing. */
export interface TourPlayer {
  readonly running: ReadableStore<RunningTour | null>;
  /**
   * Starts a tour in place of the running one, and returns the function that
   * ends it. A tour without the step it starts at does not start.
   */
  readonly start: (tour: Tour) => () => void;
  /** Shows a step of the running tour. An index it does not have changes nothing. */
  readonly goTo: (index: number) => void;
  readonly end: () => void;
}

export const createTourPlayer = (): TourPlayer => {
  const running = createReadableStore<RunningTour | null>(null);

  const show = (tour: Tour, index: number) => {
    const step = tour.steps[index];
    if (step) {
      running.set({ tour, step, index });
      tour.onStepChange?.(index);
    }
  };

  const end = () => {
    const ended = running.get();
    running.set(null);
    ended?.tour.onStepChange?.(null);
  };

  return {
    running,
    start: (tour) => {
      // A copy, so that the function returned ends this start of the tour and
      // no later one.
      const started = { ...tour };
      const index = started.startAt ?? 0;
      const step = started.steps[index];
      if (step) {
        const replaced = running.get()?.tour;
        running.set({ tour: started, step, index });
        // It may start a tour in reply, which then replaces this one.
        replaced?.onStepChange?.(null);
        if (running.get()?.tour === started) {
          started.onStepChange?.(index);
        }
      }

      return () => {
        if (running.get()?.tour === started) {
          end();
        }
      };
    },
    goTo: (index) => {
      const current = running.get();
      if (current) {
        show(current.tour, index);
      }
    },
    end,
  };
};
