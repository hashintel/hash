import { describe, expect, it } from "vitest";

import { createEventPlayback } from "./event-playback";

const covered = 10;

describe("what moved the viewed time", () => {
  it("is a reset before anything moved it, and after a stop", () => {
    const playback = createEventPlayback();
    expect(playback.state.get().movedBy).toBe("reset");

    playback.setTime(4, covered);
    playback.stop();

    expect(playback.state.get()).toMatchObject({ time: 0, movedBy: "reset" });
  });

  it("is a scrub for a time that was picked, and a step when the caller says so", () => {
    const playback = createEventPlayback();

    playback.setTime(4, covered);
    expect(playback.state.get()).toMatchObject({ time: 4, movedBy: "scrub" });

    playback.setTime(5, covered, "step");
    expect(playback.state.get()).toMatchObject({ time: 5, movedBy: "step" });
  });

  it("is playback once a tick moved the time", () => {
    const playback = createEventPlayback();
    playback.setTime(4, covered);
    playback.play();

    // The first tick only starts the clock.
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: false,
    });
    expect(playback.state.get().movedBy).toBe("scrub");

    playback.tick({
      currentTime: 500,
      coveredTime: covered,
      simulationDone: false,
    });
    expect(playback.state.get()).toMatchObject({
      time: 4.5,
      movedBy: "playback",
    });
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
      movedBy: "scrub",
    });
  });
});
