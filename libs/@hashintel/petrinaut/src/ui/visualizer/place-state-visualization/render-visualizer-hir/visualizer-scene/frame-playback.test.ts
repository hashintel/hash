import { describe, expect, it } from "vitest";

import { frameCauseOf } from "./frame-playback";

import type { FramePlayback } from "./frame-playback";

const playing: FramePlayback = {
  seeks: 3,
  firing: 7,
  speed: 1,
  stopped: false,
};

describe("frameCauseOf", () => {
  it("moves shapes only for a frame that play reached by passing a firing", () => {
    expect(frameCauseOf(playing, { ...playing, firing: 8 }, true)).toBe(
      "event",
    );
    // Time passed, and the speed changed, with no firing.
    expect(frameCauseOf(playing, { ...playing, speed: 10 }, true)).toBe("flow");
  });

  it.each<[string, FramePlayback | null, FramePlayback, boolean]>([
    ["is the first one", null, playing, true],
    [
      "the view was put at, on another firing",
      playing,
      { ...playing, seeks: 4, firing: 2 },
      true,
    ],
    [
      "the view was put at, on the same firing",
      playing,
      { ...playing, seeks: 4 },
      true,
    ],
    [
      "has no run under it",
      playing,
      { ...playing, firing: 8, stopped: true },
      true,
    ],
    [
      "is shown with movement switched off",
      playing,
      { ...playing, firing: 8 },
      false,
    ],
  ])("shows as it is a frame that %s", (_reason, previous, next, animated) => {
    expect(frameCauseOf(previous, next, animated)).toBe("seek");
  });
});
