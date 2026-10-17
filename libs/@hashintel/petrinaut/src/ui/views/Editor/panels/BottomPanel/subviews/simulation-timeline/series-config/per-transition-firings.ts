import type { TimelineSeriesConfig } from "../types";
import type { Transition } from "@hashintel/petrinaut-core";

/** Colour of every transition lane: a firing is an event, not a quantity. */
export const TRANSITION_LANE_COLOR = "#64748b";

/**
 * Builds the per-transition firings view for the split timeline.
 *
 * Each transition becomes one series whose value is the number of times it
 * fired in that frame (0 on most frames), taken as the step in the engine's
 * cumulative count. The lane draws a tick per firing frame rather than a
 * line, so no smoothing is applied here.
 */
export function buildPerTransitionFiringsSeriesConfig(args: {
  transitions: Transition[];
}): TimelineSeriesConfig {
  const { transitions } = args;
  const transitionIds = transitions.map((transition) => transition.id);
  const prevFiringCounts: number[] = transitions.map(() => 0);
  let lastTime: number | null = null;

  return {
    series: transitions.map((transition) => ({
      seriesId: `transition__${transition.id}`,
      seriesName: transition.name,
      color: TRANSITION_LANE_COLOR,
    })),
    extract: (frame, seriesIdx, time) => {
      const id = transitionIds[seriesIdx];
      if (!id) {
        return 0;
      }
      // A new run starts over at time 0; forget the old run's counts.
      if (seriesIdx === 0) {
        if (lastTime !== null && time < lastTime) {
          prevFiringCounts.fill(0);
        }
        lastTime = time;
      }

      const firingCount = frame.getTransitionState(id)?.firingCount ?? 0;
      const firings = Math.max(0, firingCount - prevFiringCounts[seriesIdx]!);
      prevFiringCounts[seriesIdx] = firingCount;
      return firings;
    },
  };
}
