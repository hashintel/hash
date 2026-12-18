import type { VisualizerEvent } from "../../plugins/plugin-visualizer";
import type { NetState } from "../net-state";
import type { PictureRun } from "./picture-driver";
import type {
  EventSimulation,
  SimulationFrameReader,
} from "@hashintel/petrinaut-core";

/** One net of a run: how to read its state from a frame, and its transitions as the run names them. */
export interface RunNet {
  /** The state of the net in a frame of the run. */
  readState(frame: SimulationFrameReader): NetState;
  /**
   * The name of the net's transition the run fires under `flatId`, or
   * `undefined` for a transition of another net of the composition.
   */
  transitionName(flatId: string): string | undefined;
}

/**
 * A run as the picture of one of its nets is shown it. The reference frames
 * a continuous run keeps between two firings are no events of it.
 */
export const pictureRunOf = (
  simulation: EventSimulation,
  net: RunNet,
): PictureRun => {
  const stateOf = (frame: SimulationFrameReader | null): NetState | null =>
    frame ? net.readState(frame) : null;

  return {
    continuous: simulation.continuity === "continuous",
    eventAt: (time) => {
      const index = simulation.findEventIndexAt(time);
      return index < 0 ? null : simulation.findDiscreteEventAtOrBefore(index);
    },
    eventAfter: (index) => simulation.findDiscreteEventAfter(index),
    timeOf: (index) => simulation.getEvent(index)?.time ?? 0,
    firingOf: (index): VisualizerEvent | null => {
      const event = simulation.getEvent(index);
      if (event?.kind !== "firing") {
        return null;
      }
      return {
        index,
        time: event.time,
        transitions: event.firedTransitionIds.flatMap(
          (flatId) => net.transitionName(flatId) ?? [],
        ),
      };
    },
    stateOf: (index) => stateOf(simulation.getEventState(index)),
    stateAt: (time) => stateOf(simulation.getStateAt(time)),
  };
};
