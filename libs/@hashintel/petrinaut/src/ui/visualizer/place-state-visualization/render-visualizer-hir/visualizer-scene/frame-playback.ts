/**
 * What the movement of a scene reads of the editor: the playback of the
 * frame on screen, and the reason a frame is shown that follows from it.
 */
import { use } from "react";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { useStoreSelector } from "../../../../../react/shared/use-store";
import { SimulationContext } from "../../../../../react/simulation/context";

import type { FrameCause } from "./scene-motion";

export type FramePlayback = {
  /** How many times the view was put at a time rather than played to it. */
  seeks: number;
  /** The last firing at or before the viewed time, or `null` with no run. */
  firing: number | null;
  /** Simulated seconds played per second. */
  speed: number;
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
  const firing = useStoreSelector(
    playbackStore,
    (playback) =>
      eventSimulation?.findDiscreteEventAtOrBefore(
        eventSimulation.findEventIndexAt(playback.time),
      ) ?? null,
  );
  return { seeks, firing, speed };
};

/**
 * Why the frame of `next` is shown after the frame of `previous`. Only a
 * frame that play reached by passing a firing moves a shape, and none does
 * with movement switched off.
 */
export const frameCauseOf = (
  previous: FramePlayback | null,
  next: FramePlayback,
  animated: boolean,
): FrameCause => {
  if (!animated || previous?.seeks !== next.seeks) {
    return "seek";
  }
  return next.firing === previous.firing ? "flow" : "event";
};
