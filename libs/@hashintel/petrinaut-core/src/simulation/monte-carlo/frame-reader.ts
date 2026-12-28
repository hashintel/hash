import { readTokenRecord } from "../../tokens/token-layout";

import type { TokenRecord } from "../../types/sdcpn";
import type {
  SimulationFrameRawView,
  SimulationFrameReader,
  SimulationFrameState,
} from "../api";
import type { MonteCarloRunState } from "./internal-types";

/**
 * The frame a run stands at, as a compiled program reads it, for as long as
 * the run lasts.
 *
 * A run swaps its two buffers at each advance and grows them when its tokens
 * need the room, and keeps everything else. So there is one view for the
 * run, pointed at the current buffers each time it is asked for: reading a
 * run after every advance builds nothing. The view it gives is only good
 * until the run advances again.
 */
export const createMonteCarloRunFrameView = (
  run: MonteCarloRunState,
): Required<Pick<SimulationFrameReader, "getRawView">> => {
  const view: SimulationFrameRawView = {
    ...run.currentFrame.tokenViews,
    placeCounts: run.currentFrame.placeCounts,
    placeOffsets: run.currentFrame.placeOffsets,
    placeIndexById: run.simulation.frameLayout.placeIndexById,
    stringPool: run.simulation.stringPool,
    parameterValues: run.parameterValues,
  };
  return {
    getRawView() {
      const { tokenViews, placeCounts, placeOffsets } = run.currentFrame;
      view.f64 = tokenViews.f64;
      view.u64 = tokenViews.u64;
      view.u8 = tokenViews.u8;
      view.placeCounts = placeCounts;
      view.placeOffsets = placeOffsets;
      return view;
    },
  };
};

/**
 * Reads a run's current frame. `position` is where the run stands when it
 * does not count its own frames, as a run a driver advances does not.
 */
export function createMonteCarloFrameReader(
  run: MonteCarloRunState,
  position: { number: number; time: number } = {
    number: run.frameNumber,
    time: run.frameNumber * run.simulation.dt,
  },
): SimulationFrameReader {
  const { currentFrame, simulation } = run;
  const { frameLayout } = simulation;

  const getPlaceTokenCount = (placeId: string): number => {
    const placeIndex = frameLayout.placeIndexById.get(placeId);
    return placeIndex === undefined
      ? 0
      : (currentFrame.placeCounts[placeIndex] ?? 0);
  };

  return {
    number: position.number,
    time: position.time,
    getPlaceTokenCount,
    getRawView() {
      return {
        ...currentFrame.tokenViews,
        placeCounts: currentFrame.placeCounts,
        placeOffsets: currentFrame.placeOffsets,
        placeIndexById: frameLayout.placeIndexById,
        stringPool: simulation.stringPool,
        // This run's resolved net parameters (config values merged with any
        // per-run overrides), so ambient `parameters.<name>` reads in metrics
        // reflect the parameters this run actually used.
        parameterValues: run.parameterValues,
      };
    },
    getPlaceTokens(place) {
      const placeIndex = frameLayout.placeIndexById.get(place.id);
      if (placeIndex === undefined) {
        return [];
      }

      const count = currentFrame.placeCounts[placeIndex] ?? 0;
      const tokenLayout = frameLayout.placeTokenLayouts[placeIndex];
      const byteOffset = currentFrame.placeOffsets[placeIndex] ?? 0;
      if (count === 0 || !tokenLayout || tokenLayout.strideBytes === 0) {
        return [];
      }

      const tokens: TokenRecord[] = [];
      for (let tokenIndex = 0; tokenIndex < count; tokenIndex++) {
        tokens.push(
          readTokenRecord(
            tokenLayout,
            currentFrame.tokenViews,
            byteOffset + tokenIndex * tokenLayout.strideBytes,
            // The run's pool never crosses threads — metric frames carry
            // plain decoded values.
            simulation.stringPool,
          ),
        );
      }

      return tokens;
    },
    getTransitionState(transitionId) {
      const transitionIndex = frameLayout.transitionIndexById.get(transitionId);
      if (transitionIndex === undefined) {
        return null;
      }

      return {
        timeSinceLastFiringMs:
          currentFrame.transitionElapsed[transitionIndex] ?? 0,
        firedInThisFrame:
          (currentFrame.transitionFiredFlags[transitionIndex] ?? 0) === 1,
        firingCount: currentFrame.transitionFiringCounts[transitionIndex] ?? 0,
      };
    },
    toFrameState() {
      const places: SimulationFrameState["places"] = {};
      for (
        let placeIndex = 0;
        placeIndex < frameLayout.placeIds.length;
        placeIndex++
      ) {
        const placeId = frameLayout.placeIds[placeIndex]!;
        places[placeId] = {
          tokenCount: currentFrame.placeCounts[placeIndex] ?? 0,
        };
      }

      return {
        number: position.number,
        places,
      };
    },
  };
}
