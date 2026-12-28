import { describe, expect, it } from "vitest";

import { createEventPlayback } from "./event-playback";

const covered = 10;

describe("whether the viewed time goes on from the one before it", () => {
  it("does for a step, and not for a time the view was put at", () => {
    const playback = createEventPlayback();
    expect(playback.state.get().continues).toBe(false);

    playback.stepTo(4, covered);
    expect(playback.state.get()).toMatchObject({ time: 4, continues: true });

    playback.setTime(5, covered);
    expect(playback.state.get()).toMatchObject({ time: 5, continues: false });

    playback.stepTo(6, covered);
    playback.stop();
    expect(playback.state.get()).toMatchObject({ time: 0, continues: false });
  });

  it("does once a tick of play moved the time", () => {
    const playback = createEventPlayback();
    playback.setTime(4, covered);
    playback.play();

    // The first tick only starts the clock.
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: false,
    });
    expect(playback.state.get().continues).toBe(false);

    playback.tick({
      currentTime: 500,
      coveredTime: covered,
      simulationDone: false,
    });
    expect(playback.state.get()).toMatchObject({ time: 4.5, continues: true });
  });

  it("stays what it was when a tick only ends the play", () => {
    const playback = createEventPlayback();
    playback.setTime(covered, covered);
    playback.play();

    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: true,
    });

    expect(playback.state.get()).toMatchObject({
      playState: "Paused",
      time: covered,
      continues: false,
    });
  });
});

describe("the playback speed", () => {
  it("resumes at the selected slow speed after rewinding while paused", () => {
    const playback = createEventPlayback();
    const tickAt = (currentTime: number) =>
      playback.tick({
        currentTime,
        coveredTime: covered,
        simulationDone: false,
      }).time;

    expect(playback.state.get().speed).toBe(1);
    playback.setSpeed(0.05);
    playback.play();
    tickAt(0);
    expect(tickAt(2000)).toBeCloseTo(0.1);

    playback.pause();
    playback.setTime(0.04, covered);
    expect(tickAt(5000)).toBeCloseTo(0.04);
    playback.play();
    expect(tickAt(7000)).toBeCloseTo(0.04);
    expect(tickAt(8000)).toBeCloseTo(0.09);
  });
});
