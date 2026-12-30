/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { constantStore } from "../../../../../react/shared/use-store";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../../../../react/simulation/context";
import { SlowedSpeed } from "./slowed-speed";

import type { EventPlaybackContextValue } from "../../../../../react/event-playback/context";
import type { PlaybackState, RunClock } from "@hashintel/petrinaut-core";

afterEach(cleanup);

const shownFor = (
  playState: PlaybackState,
  actualSpeed: number,
  clock: RunClock = "time",
) => {
  cleanup();
  const playback = {
    playbackStore: constantStore({
      playState,
      time: 3,
      speed: 1,
      actualSpeed,
      mode: "computeBuffer",
      continues: true,
    }),
  } as unknown as EventPlaybackContextValue;
  render(
    <SimulationContext value={{ ...DEFAULT_SIMULATION_CONTEXT, clock }}>
      <EventPlaybackContext value={playback}>
        <SlowedSpeed />
      </EventPlaybackContext>
    </SimulationContext>,
  );
  return (
    screen.queryByTitle("Slowed down for a fast step")?.textContent ?? null
  );
};

it("shows the speed play is slowed to while it plays, and nothing otherwise", () => {
  expect(shownFor("Playing", 0.00452)).toBe("0.0045x");
  expect(shownFor("Playing", 0.00452, "steps")).toBe("0.0045/s");
  expect(shownFor("Playing", 1)).toBeNull();
  expect(shownFor("Paused", 0.00452)).toBeNull();
});
