import { describe, expect, it } from "vitest";

import { limitedAdvance, limitedSpeed, SPEED_LIMIT_EASE } from "./speed-limit";

import type { FindSpeedLimitSpans, SpeedLimitSpan } from "./speed-limit";

/** Finds among `spans` the ones that overlap the range asked for. */
const spansOf =
  (...spans: SpeedLimitSpan[]): FindSpeedLimitSpans =>
  (from, to) =>
    spans.filter((span) => span.end >= from && span.start <= to);

/** A labelling step as the PET factory has it: 0.07 simulated seconds long. */
const labelling: SpeedLimitSpan = { start: 5, end: 5.07, speed: 0.0045 };

/** Plays from `time` at `fps` until past `until`, recording each frame. */
const play = (
  time: number,
  chosen: number,
  fps: number,
  findSpans: FindSpeedLimitSpans,
  until: number,
) => {
  const frames: { from: number; to: number }[] = [];
  let at = time;
  while (at <= until && frames.length < 1_000_000) {
    const to = at + limitedAdvance(at, chosen, 1 / fps, findSpans);
    frames.push({ from: at, to });
    at = to;
  }
  return frames;
};

describe("limitedAdvance", () => {
  it.each([60, 30])("enters a limited step at its limit at %i fps", (fps) => {
    const frames = play(0, 1, fps, spansOf(labelling), labelling.start);
    const entering = frames.find(({ to }) => to >= labelling.start);
    expect(entering).toBeDefined();
    // The part of the frame inside the step goes at most at the limit.
    expect(entering!.to - labelling.start).toBeLessThanOrEqual(
      (labelling.speed / fps) * (1 + 1e-9),
    );
    // Where that frame starts, play is already near the limit: within
    // 1 / (fps * ease - 1) of it, 7% at 60 fps.
    expect(
      limitedSpeed(entering!.from, 1, spansOf(labelling)),
    ).toBeLessThanOrEqual(
      labelling.speed * (1 + 1 / (fps * SPEED_LIMIT_EASE - 1)) + 1e-12,
    );
  });

  it("shows every frame of a limited step at its limit", () => {
    const frames = play(0, 1, 60, spansOf(labelling), labelling.end);
    const inside = frames.filter(
      ({ from }) => from >= labelling.start && from < labelling.end,
    );
    const expected = ((labelling.end - labelling.start) / labelling.speed) * 60;
    expect(inside.length).toBeGreaterThanOrEqual(Math.floor(expected));
    expect(inside.length).toBeLessThanOrEqual(Math.ceil(expected) + 1);
  });

  it("does not jump into a step on a long frame", () => {
    // Two seconds away from the tab at 1x, one simulated second short of it:
    // one second gets play there, which leaves one to cross it.
    expect(limitedAdvance(4, 1, 2, spansOf(labelling))).toBeCloseTo(
      1 + labelling.speed,
      9,
    );
    expect(limitedAdvance(4, 120, 5, spansOf(labelling))).toBeCloseTo(
      1 + labelling.speed * (5 - 1 / 120),
      9,
    );
  });

  it("speeds back up after a step, to the chosen speed", () => {
    const after = labelling.end;
    const findSpans = spansOf(labelling);
    // A frame's advance from `at`, as a speed.
    const speedAt = (at: number) =>
      limitedAdvance(at, 1, 1 / 60, findSpans) * 60;
    expect(speedAt(after)).toBeCloseTo(labelling.speed, 9);
    const halfway = (1 - labelling.speed) * SPEED_LIMIT_EASE * 0.5;
    expect(speedAt(after + halfway)).toBeCloseTo(
      labelling.speed + halfway / SPEED_LIMIT_EASE,
      9,
    );
    expect(speedAt(after + SPEED_LIMIT_EASE)).toBe(1);
  });

  it("takes the lowest limit where steps overlap", () => {
    const findSpans = spansOf(
      { start: 0, end: 10, speed: 0.009 },
      { start: 2, end: 3, speed: 0.005 },
      { start: 2.5, end: 4, speed: 0.008 },
    );
    expect(limitedAdvance(1, 1, 1, findSpans)).toBeCloseTo(0.009, 9);
    expect(limitedAdvance(2.6, 1, 1, findSpans)).toBeCloseTo(0.005, 9);
    expect(limitedAdvance(3.5, 1, 1, findSpans)).toBeCloseTo(0.008, 9);
  });

  it("leaves a chosen speed below the limit as it is", () => {
    const findSpans = spansOf(labelling);
    expect(limitedAdvance(5.01, 0.001, 1, findSpans)).toBeCloseTo(0.001, 12);
  });

  it("holds a step that has not ended yet", () => {
    const findSpans = spansOf({ start: 1, end: Infinity, speed: 0.01 });
    expect(limitedAdvance(50, 10, 1, findSpans)).toBeCloseTo(0.01, 12);
  });
});

describe("limitedSpeed", () => {
  it("is the limit inside a step and the chosen speed far from one", () => {
    const findSpans = spansOf(labelling);
    expect(limitedSpeed(5.03, 10, findSpans)).toBe(labelling.speed);
    expect(limitedSpeed(5.03 - 0.1, 10, findSpans)).toBeCloseTo(
      labelling.speed + (0.1 - 0.03) / SPEED_LIMIT_EASE,
      9,
    );
    expect(limitedSpeed(0, 10, findSpans)).toBe(10);
  });
});
