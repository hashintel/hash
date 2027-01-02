import { use, useEffect, useEffectEvent } from "react";

import { useCompositionStateIndex } from "../../../react/document/use-composition-state";
import { EventPlaybackContext } from "../../../react/event-playback/context";
import { ExecutionFrameSourceContext } from "../../../react/execution-frame/context";
import { SimulationContext } from "../../../react/simulation/context";
import { useEditorState } from "../../../react/state/editor-context";
import { useAnimationsEnabled } from "../../shared/use-animations-enabled";
import { useNetStateReader, type VisualizedNet } from "../net-state";
import { createRunFollower } from "./follow-run";
import { pictureRunOf } from "./picture-run";

import type { SimulationFrameReader } from "../../../react/simulation/context";
import type { PictureDriver } from "./picture-driver";
import type { EventSimulation } from "@hashintel/petrinaut-core";

interface PictureStateProps {
  driver: PictureDriver;
  /** The net as the code on the canvas was read against it. */
  net: VisualizedNet;
  /**
   * The component instances that lead from the root net to the state drawn:
   * empty for the root net, `null` for a component nothing instantiates.
   */
  path: readonly string[] | null;
}

/**
 * Shows the picture the run as its view moves.
 *
 * The view moves at frame rate, so nothing here renders for it: the driver
 * is told from the stores themselves. What the states are read with is the
 * latest the component rendered with, and another net has the state read
 * again, as a paused view does not move.
 */
const FollowedRun: React.FC<
  PictureStateProps & { simulation: EventSimulation; animateSteps: boolean }
> = ({ driver, simulation, net, path, animateSteps }) => {
  const { playbackStore } = use(EventPlaybackContext);
  const animations = useAnimationsEnabled();
  const readState = useNetStateReader(net, path);
  const stateIndex = useCompositionStateIndex();

  const stateOf = useEffectEvent((frame: SimulationFrameReader) =>
    readState(frame),
  );
  // A run names a transition by where it is in the composition.
  const transitionName = useEffectEvent((flatId: string) =>
    path === null
      ? undefined
      : net.transitions.find(
          (transition) =>
            stateIndex.flatTransitionId(path, transition.id) === flatId,
        )?.name,
  );

  useEffect(() => {
    const run = pictureRunOf(simulation, {
      readState: (frame) => stateOf(frame),
      transitionName: (flatId) => transitionName(flatId),
    });
    const follow = createRunFollower(run, animations, animateSteps);
    const show = () => {
      const view = follow(playbackStore.get());
      if (view) {
        driver.show(view);
      }
    };
    show();
    const stopPlayback = playbackStore.subscribe(show);
    // A run with no event yet shows its first state once it is recorded.
    const stopTrace = simulation.trace.subscribe(show);
    return () => {
      stopPlayback();
      stopTrace();
    };
  }, [driver, simulation, playbackStore, animations, animateSteps, net]);

  return null;
};

/**
 * Shows the picture the one state there is without a run of events: the
 * frame in view of another source, such as Actual mode, or the net as it
 * starts.
 */
const ShownFrame: React.FC<PictureStateProps> = ({ driver, net, path }) => {
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  const animated = useAnimationsEnabled();
  const frame = totalFrames > 0 ? currentFrameReader : null;
  const state = useNetStateReader(net, path)(frame);
  const time = frame?.time ?? 0;

  useEffect(() => {
    driver.show({ state, time, speed: 1, firings: null, animated });
  }, [driver, state, time, animated]);

  return null;
};

/** Tells the driver what the picture shows: a run of events, or one state. */
export const PictureState: React.FC<
  PictureStateProps & { animateSteps: boolean }
> = ({ driver, net, path, animateSteps }) => {
  const { eventSimulation } = use(SimulationContext);
  const inActualMode = useEditorState(
    (editor) => editor.globalMode === "actual",
  );

  return eventSimulation && !inActualMode ? (
    <FollowedRun
      driver={driver}
      animateSteps={animateSteps}
      simulation={eventSimulation}
      net={net}
      path={path}
    />
  ) : (
    <ShownFrame driver={driver} net={net} path={path} />
  );
};
