import { describe, expect, it } from "vitest";

import { createEventPlayback } from "./event-playback";

describe("createEventPlayback", () => {
  it("counts the times the view was put at a time, and not the times it played to one", () => {
    const playback = createEventPlayback();
    const seeks = () => playback.state.get().seeks;
    expect(seeks()).toBe(0);

    playback.play();
    playback.tick({ currentTime: 0, coveredTime: 10, simulationDone: false });
    playback.tick({ currentTime: 500, coveredTime: 10, simulationDone: false });
    expect(playback.state.get().time).toBe(0.5);
    expect(seeks()).toBe(0);

    // Playing to the end of a finished run pauses it, which is no seek.
    playback.tick({
      currentTime: 60_000,
      coveredTime: 10,
      simulationDone: true,
    });
    expect(playback.state.get()).toMatchObject({
      playState: "Paused",
      time: 10,
      seeks: 0,
    });

    playback.setTime(4, 10);
    expect(seeks()).toBe(1);
    // Put where it already is, the view was still put there.
    playback.setTime(4, 10);
    expect(seeks()).toBe(2);

    playback.setSpeed(10);
    playback.pause();
    expect(seeks()).toBe(2);

    playback.stop();
    expect(playback.state.get()).toMatchObject({ time: 0, seeks: 3 });
  });
});
