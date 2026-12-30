/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { constantStore } from "../../../../../react/shared/use-store";
import {
  DEFAULT_SIMULATION_CONTEXT,
  SimulationContext,
} from "../../../../../react/simulation/context";
import { EventTimeControls } from "./event-time-controls";

import type { EventPlaybackContextValue } from "../../../../../react/event-playback/context";
import type { RunClock, RunContinuity } from "@hashintel/petrinaut-core";

const setTime = vi.fn<(time: number) => void>();
const stepToEvent = vi.fn<(direction: -1 | 1) => void>();

afterEach(() => {
  cleanup();
  setTime.mockClear();
  stepToEvent.mockClear();
});

const playback = (
  time: number,
  coveredTime: number,
  { playState = "Paused", actualSpeed = 1 } = {},
) =>
  ({
    coveredTime,
    eventCount: 1,
    playbackStore: constantStore({
      playState,
      time,
      speed: 1,
      actualSpeed,
      mode: "computeBuffer",
      continues: false,
    }),
    setTime,
    stepToEvent,
  }) as unknown as EventPlaybackContextValue;

const renderControls = (
  clock: RunClock,
  continuity: RunContinuity = clock === "steps" ? "discrete" : "continuous",
  {
    coveredTime = 12,
    showEventSteppers,
    playState,
    actualSpeed,
  }: {
    coveredTime?: number;
    showEventSteppers?: boolean;
    playState?: string;
    actualSpeed?: number;
  } = {},
) =>
  render(
    <SimulationContext
      value={{ ...DEFAULT_SIMULATION_CONTEXT, clock, continuity }}
    >
      <EventPlaybackContext
        value={playback(3.4, coveredTime, { playState, actualSpeed })}
      >
        <EventTimeControls
          disabled={false}
          showEventSteppers={showEventSteppers}
        />
      </EventPlaybackContext>
    </SimulationContext>,
  );

describe("EventTimeControls", () => {
  it("reads a timed run in seconds, with a scrubber that stops between them", () => {
    renderControls("time");

    expect(
      screen.getByRole("timer", {
        name: "Elapsed 3.400 seconds of 12.000 seconds computed",
      }),
    ).toBeTruthy();
    const slider = screen.getByRole("slider", {
      name: "Viewed simulation time",
    });
    expect(slider.getAttribute("aria-valuenow")).toBe("3.4");
    expect(slider.getAttribute("aria-valuemax")).toBe("12");
    expect(slider.getAttribute("aria-valuetext")).toBe("3.400 seconds");
    expect(
      screen.getByRole("button", { name: "Go to the next event" }),
    ).toBeTruthy();
  });

  it("reads an untimed run in steps, with a scrubber that rests on the step reached", () => {
    renderControls("steps");

    const readout = screen.getByRole("timer", {
      name: "Step 3 of 12 computed",
    });
    expect(readout.textContent).toBe("Step 3of 12");
    const slider = screen.getByRole("slider", { name: "Viewed step" });
    // Between two steps the thumb is on the one reached, as the readout is.
    expect(slider.getAttribute("aria-valuenow")).toBe("3");
    expect(slider.getAttribute("aria-valuetext")).toBe("step 3");
    expect(
      screen.getByRole("button", { name: "Go to the next step" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Go to the previous step" }),
    ).toBeTruthy();
  });

  it("moves the scrubber of a discrete run from event to event with the arrow keys", () => {
    renderControls("time", "discrete");
    const slider = screen.getByRole("slider", {
      name: "Viewed simulation time",
    });

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(stepToEvent.mock.calls).toEqual([[1], [-1]]);
    expect(setTime).not.toHaveBeenCalled();
    // Home and End are the slider's own, and go to its ends.
    fireEvent.keyDown(slider, { key: "End" });
    expect(stepToEvent).toHaveBeenCalledTimes(2);
    expect(setTime.mock.calls).toEqual([[12]]);
    // A page key jumps a tenth of the run, to rest on the firing reached.
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(stepToEvent).toHaveBeenCalledTimes(2);
    expect(setTime.mock.calls[1]?.[0]).toBeCloseTo(4.6);
  });

  it("leaves the arrow keys of a continuous run to the scrubber", () => {
    renderControls("time", "continuous");

    fireEvent.keyDown(
      screen.getByRole("slider", { name: "Viewed simulation time" }),
      { key: "ArrowRight" },
    );
    expect(stepToEvent).not.toHaveBeenCalled();
  });

  it("shows the speed play is slowed to while it plays, and nothing otherwise", () => {
    renderControls("time", "continuous", {
      playState: "Playing",
      actualSpeed: 0.00452,
    });
    expect(screen.getByTitle("Slowed down for a fast step").textContent).toBe(
      "0.0045x",
    );
    cleanup();

    renderControls("time", "continuous", {
      playState: "Paused",
      actualSpeed: 0.00452,
    });
    expect(screen.queryByTitle("Slowed down for a fast step")).toBeNull();
  });
});
