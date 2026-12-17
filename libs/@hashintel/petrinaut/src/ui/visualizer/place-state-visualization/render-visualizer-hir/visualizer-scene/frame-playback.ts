/**
 * What the editor knows about the frame on screen that the frame's scene
 * does not hold, and the reason a frame is shown that follows from it.
 *
 * This is all of the editor that the movement of a scene reads. A scene
 * drawn anywhere else needs the same four facts from its host.
 */
import { use } from "react";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { useStoreSelector } from "../../../../../react/shared/use-store";
import { SimulationContext } from "../../../../../react/simulation/context";

import type { FrameCause } from "./scene-motion";

export type FramePlayback = {
  /** How many times the view was put at a time rather than played to it. */
  seeks: number;
  /**
   * The last firing at or before the viewed time, by its place in the run,
   * or `null` with no run to read. It changes when play passes a firing.
   */
  firing: number | null;
  /** Simulated seconds played per second. */
  speed: number;
  /** Whether no run is being viewed. */
  stopped: boolean;
};

/**
 * The playback of the frame being rendered. Read while rendering, so it
 * belongs to the same viewed time as the scene rendered with it.
 */
export const useFramePlayback = (): FramePlayback => {
  const { playbackStore } = use(EventPlaybackContext);
  const { eventSimulation } = use(SimulationContext);
  const seeks = useStoreSelector(playbackStore, (playback) => playback.seeks);
  const speed = useStoreSelector(playbackStore, (playback) => playback.speed);
  const stopped = useStoreSelector(
    playbackStore,
    (playback) => playback.playState === "Stopped",
  );
  const firing = useStoreSelector(playbackStore, (playback) =>
    eventSimulation
      ? eventSimulation.findDiscreteEventAtOrBefore(
          eventSimulation.findEventIndexAt(playback.time),
        )
      : null,
  );
  return { seeks, firing, speed, stopped };
};

/**
 * Why the frame of `next` is shown after the frame of `previous`.
 *
 * Only a frame that play reached by passing a firing moves a shape. A frame
 * the view was put at is shown as it is: the first one, any frame with no
 * run under it, and any frame when movement is switched off, too. The rest
 * is time passing, where the state already says where each shape is.
 */
export const frameCauseOf = (
  previous: FramePlayback | null,
  next: FramePlayback,
  animated: boolean,
): FrameCause => {
  if (
    !animated ||
    previous === null ||
    next.stopped ||
    next.seeks !== previous.seeks
  ) {
    return "seek";
  }
  return next.firing === previous.firing ? "flow" : "event";
};
