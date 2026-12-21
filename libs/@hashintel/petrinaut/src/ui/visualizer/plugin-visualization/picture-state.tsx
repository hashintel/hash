import { use, useEffect, useEffectEvent } from "react";

import { useCompositionStateIndex } from "../../../react/document/use-composition-state";
import { EventPlaybackContext } from "../../../react/event-playback/context";
import { ExecutionFrameSourceContext } from "../../../react/execution-frame/context";
import { SimulationContext } from "../../../react/simulation/context";
import { useEditorState } from "../../../react/state/editor-context";
import { useUserSettings } from "../../../react/state/user-settings-context";
import { useNetStateReader, type VisualizedNet } from "../net-state";
import { pictureRunOf } from "./picture-run";

import type { SimulationFrameReader } from "../../../react/simulation/context";
import type { PictureDriver } from "./picture-driver";
import type { EventSimulation } from "@hashintel/petrinaut-core";

interface PictureStateProps {
  driver: PictureDriver;
  net: VisualizedNet;
  /**
   * The component instances that lead from the root net to the state drawn:
   * empty for the root net, `null` for a component nothing instantiates.
   */
  path: readonly string[] | null;
}

/**
 * Gives the picture each state of the run as its view moves.
 *
 * The view moves at frame rate, so nothing here renders for it: the driver
 * is told from the stores themselves. What the states are read with is the
 * latest the component rendered with.
 */
const FollowedRun: React.FC<
  PictureStateProps & { simulation: EventSimulation }
> = ({ driver, simulation, net, path }) => {
  const { playbackStore } = use(EventPlaybackContext);
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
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
    // A system that asks for reduced motion is shown each state at once, as
    // a user who switched animations off is.
    const animate =
      showAnimations &&
      !(
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    driver.follow(run, playbackStore.get(), animate);

    const moved = () => driver.moved(playbackStore.get());
    const stopPlayback = playbackStore.subscribe(moved);
    // A run with no event yet shows its first state once it is recorded.
    const stopTrace = simulation.trace.subscribe(moved);
    return () => {
      stopPlayback();
      stopTrace();
    };
  }, [driver, simulation, playbackStore, showAnimations]);

  return null;
};

/**
 * Gives the picture the one state there is to show without a run of events:
 * the frame in view of another source, such as Actual mode, or the net as it
 * starts.
 */
const ShownFrame: React.FC<PictureStateProps> = ({ driver, net, path }) => {
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  const state = useNetStateReader(
    net,
    path,
  )(totalFrames > 0 ? currentFrameReader : null);

  useEffect(() => {
    driver.rest(state);
  }, [driver, state]);

  return null;
};

/** Tells the driver what the picture is to show: a run of events, or one state. */
export const PictureState: React.FC<PictureStateProps> = ({
  driver,
  net,
  path,
}) => {
  const { eventSimulation } = use(SimulationContext);
  const inActualMode = useEditorState(
    (editor) => editor.globalMode === "actual",
  );

  return eventSimulation && !inActualMode ? (
    <FollowedRun
      driver={driver}
      simulation={eventSimulation}
      net={net}
      path={path}
    />
  ) : (
    <ShownFrame driver={driver} net={net} path={path} />
  );
};
