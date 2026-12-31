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

describe("speed limits", () => {
  const limits = () => [{ start: 6, end: 7, speed: 0.01 }];

  it("slows play inside a limited stretch and reports the speed it goes at", () => {
    const playback = createEventPlayback({ speed: 10 });
    playback.setTime(6.5, covered);
    playback.play();
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: false,
      speedLimits: limits,
    });
    playback.tick({
      currentTime: 1000,
      coveredTime: covered,
      simulationDone: false,
      speedLimits: limits,
    });

    expect(playback.state.get().time).toBeCloseTo(6.51, 9);
    expect(playback.state.get()).toMatchObject({
      speed: 10,
      actualSpeed: 0.01,
    });

    // Paused, play goes at no speed: the chosen one is shown again.
    playback.pause();
    expect(playback.state.get().actualSpeed).toBe(10);
  });

  it("keeps a slowed speed through a change of speed, until the next tick", () => {
    const playback = createEventPlayback({ speed: 1 });
    playback.setTime(6.5, covered);
    playback.play();
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: false,
      speedLimits: limits,
    });
    playback.setSpeed(120);
    expect(playback.state.get()).toMatchObject({
      speed: 120,
      actualSpeed: 0.01,
    });
  });

  it("goes at no limit once play paused itself and the view moves", () => {
    const playback = createEventPlayback({ speed: 10 });
    const ending = () => [{ start: 9, end: 20, speed: 0.01 }];
    playback.setTime(covered, covered);
    playback.play();
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: true,
      speedLimits: ending,
    });
    expect(playback.state.get()).toMatchObject({
      playState: "Paused",
      actualSpeed: 0.01,
    });

    playback.setTime(3, covered);
    expect(playback.state.get().actualSpeed).toBe(10);
  });

  it("ignores the limits at the Max speed", () => {
    const playback = createEventPlayback({ speed: Number.POSITIVE_INFINITY });
    playback.setTime(6.5, covered);
    playback.play();
    playback.tick({
      currentTime: 0,
      coveredTime: covered,
      simulationDone: false,
      speedLimits: limits,
    });

    expect(playback.state.get().time).toBe(covered);
  });
});
