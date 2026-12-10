import { describe, expect, it } from "vitest";

import {
  applyOverride,
  createSliderValues,
  endLabelContent,
  fractionAlongTrack,
  moveThumb,
  trackResolution,
} from "./slider-util";

const linear = (overrides: Partial<Parameters<typeof createSliderValues>[0]>) =>
  createSliderValues({ min: 0, max: 100, step: 1, marks: [], ...overrides });

describe("createSliderValues with a numeric step", () => {
  it("maps values to track positions and back", () => {
    const values = linear({});
    expect(values.toPosition(0)).toBe(0);
    expect(values.toPosition(25)).toBe(trackResolution / 4);
    expect(values.toPosition(100)).toBe(trackResolution);
    expect(values.fromFraction(0.25)).toBe(25);
  });

  it("clamps out-of-range values onto the track", () => {
    const values = linear({});
    expect(values.toPosition(-20)).toBe(0);
    expect(values.toPosition(140)).toBe(trackResolution);
  });

  it("snaps positions to the nearest step", () => {
    const values = linear({ step: 25 });
    expect(values.fromFraction(0.37)).toBe(25);
    expect(values.fromFraction(0.38)).toBe(50);
  });

  it("rounds up from midway between two steps", () => {
    const values = linear({ step: 25 });
    expect(values.fromFraction(0.375)).toBe(50);
    expect(values.fromFraction(0.875)).toBe(100);
  });

  it("returns decimal steps without float noise", () => {
    const values = linear({ min: -1, max: 1, step: 0.1 });
    expect(values.fromFraction(0.85)).toBe(0.7);
    expect(values.stepFrom(0.2, 1)).toBe(0.3);
    expect(values.stepFrom(0.7, -1)).toBe(0.6);
    expect(values.highest).toBe(1);
  });

  it("stops at the last full step when the step does not divide the range", () => {
    const values = linear({ max: 10, step: 3 });
    expect(values.highest).toBe(9);
    expect(values.fromFraction(1)).toBe(9);
    expect(values.stepFrom(9, 1)).toBe(9);
  });

  it("steps an off-grid value onto the grid", () => {
    const values = linear({ step: 25 });
    expect(values.stepFrom(37, 1)).toBe(50);
    expect(values.stepFrom(37, -1)).toBe(25);
    expect(values.stepFrom(50, 10)).toBe(100);
    expect(values.stepFrom(50, -10)).toBe(0);
  });

  it("generates a mark per step up to the limit", () => {
    expect(linear({ step: 25 }).stepMarks()).toEqual([
      { value: 0 },
      { value: 25 },
      { value: 50 },
      { value: 75 },
      { value: 100 },
    ]);
    expect(linear({ max: 1000 }).stepMarks()).toEqual([]);
  });
});

describe("createSliderValues stepping by marks", () => {
  const marks = [{ value: 10 }, { value: 0 }, { value: 3 }, { value: 7.5 }];
  const values = linear({ max: 10, step: "marks", marks });

  it("snaps positions to the nearest mark", () => {
    expect(values.fromFraction(0.5)).toBe(3);
    expect(values.fromFraction(0.56)).toBe(7.5);
    expect(values.fromFraction(1)).toBe(10);
  });

  it("rounds up from midway between two marks", () => {
    expect(values.fromFraction(0.875)).toBe(10);
  });

  it("steps between marks in value order", () => {
    expect(values.stepFrom(3, 1)).toBe(7.5);
    expect(values.stepFrom(3, -1)).toBe(0);
    expect(values.stepFrom(5, 1)).toBe(7.5);
    expect(values.stepFrom(0, 10)).toBe(10);
    expect(values.stepFrom(10, 1)).toBeUndefined();
  });

  it("uses the outermost marks as the bounds", () => {
    const inner = linear({
      step: "marks",
      marks: [{ value: 20 }, { value: 80 }],
    });
    expect(inner.lowest).toBe(20);
    expect(inner.highest).toBe(80);
  });

  it("ignores marks outside the range and has no values without marks", () => {
    const outside = linear({ step: "marks", marks: [{ value: 150 }] });
    expect(outside.lowest).toBeUndefined();
    expect(outside.fromFraction(0)).toBeUndefined();
  });
});

describe("createSliderValues with any step", () => {
  it("selects every value on the track, from end to end", () => {
    const values = linear({ max: 12, step: "any" });
    expect(values.fromFraction(0.3141)).toBeCloseTo(3.7692);
    expect(values.lowest).toBe(0);
    expect(values.highest).toBe(12);
    expect(values.stepMarks()).toEqual([]);
  });

  it("steps by a hundredth of the track", () => {
    const values = linear({ max: 12, step: "any" });
    expect(values.stepFrom(3.4, 1)).toBeCloseTo(3.52);
    expect(values.stepFrom(3.4, -10)).toBeCloseTo(2.2);
    expect(values.stepFrom(11.95, 1)).toBe(12);
    expect(values.stepFrom(0.05, -1)).toBe(0);
  });

  it("bounds a value by the ends alone", () => {
    const values = linear({ max: 12, step: "any" });
    expect(values.atMost(3.37)).toBe(3.37);
    expect(values.atMost(-1)).toBeUndefined();
    expect(values.atLeast(3.37)).toBe(3.37);
    expect(values.atLeast(13)).toBeUndefined();
  });
});

describe("createSliderValues page steps", () => {
  it("pages by a tenth of the steps, and at least one", () => {
    expect(linear({}).pageSteps).toBe(10);
    expect(linear({ max: 125 }).pageSteps).toBe(13);
    expect(linear({ max: 12 }).pageSteps).toBe(1);
    expect(linear({ step: "any" }).pageSteps).toBe(10);
    expect(
      linear({
        step: "marks",
        marks: [{ value: 0 }, { value: 50 }, { value: 100 }],
      }).pageSteps,
    ).toBe(1);
  });
});

describe("createSliderValues bounds", () => {
  it("finds the selectable value on either side of a bound", () => {
    const values = linear({ step: 10 });
    expect(values.atMost(35)).toBe(30);
    expect(values.atLeast(35)).toBe(40);
    expect(values.atMost(40)).toBe(40);
    expect(values.atMost(-5)).toBeUndefined();
    expect(values.atLeast(105)).toBeUndefined();
  });

  it("treats float noise in a bound as landing on its step or mark", () => {
    expect(linear({ max: 1, step: 0.1 }).atMost(0.3 - 0.1)).toBe(0.2);
    const marked = linear({
      max: 1,
      step: "marks",
      marks: [{ value: 0.2 }, { value: 0.3 }],
    });
    expect(marked.atMost(0.3 - 0.1)).toBe(0.2);
    expect(marked.atLeast(0.1 + 0.2)).toBe(0.3);
  });

  it("picks the nearer thumb, or by direction when they are stacked", () => {
    const values = linear({});
    expect(values.pickThumb([20, 80], 30)).toBe(0);
    expect(values.pickThumb([20, 80], 70)).toBe(1);
    expect(values.pickThumb([50, 50], 40)).toBe(0);
    expect(values.pickThumb([50, 50], 60)).toBe(1);
    expect(values.pickThumb([50], 10)).toBe(0);
  });
});

describe("moveThumb", () => {
  const move = (
    behavior: "none" | "push" | "swap",
    thumbs: number[],
    index: number,
    candidate: number,
    minDistance = 0,
    values = linear({}),
  ) => moveThumb({ values, thumbs, index, candidate, minDistance, behavior });

  it("moves a lone thumb anywhere", () => {
    expect(move("none", [40], 0, 90)).toEqual({ thumbs: [90], index: 0 });
  });

  it("moves freely while the thumbs stay apart", () => {
    expect(move("none", [20, 80], 0, 50, 10)).toEqual({
      thumbs: [50, 80],
      index: 0,
    });
    expect(move("push", [20, 80], 1, 40, 10)).toEqual({
      thumbs: [20, 40],
      index: 1,
    });
  });

  it("stops at the other thumb with none", () => {
    expect(move("none", [20, 80], 0, 95)).toEqual({
      thumbs: [80, 80],
      index: 0,
    });
    expect(move("none", [20, 80], 0, 95, 10)).toEqual({
      thumbs: [70, 80],
      index: 0,
    });
    expect(move("none", [20, 80], 1, 5, 10)).toEqual({
      thumbs: [20, 30],
      index: 1,
    });
  });

  it("stops on a selectable value when the gap falls between steps", () => {
    const values = linear({ step: 10 });
    expect(move("none", [20, 80], 0, 90, 15, values).thumbs).toEqual([60, 80]);
    expect(move("none", [20, 80], 1, 10, 15, values).thumbs).toEqual([20, 40]);
  });

  it("pushes the other thumb, up to the end of the track", () => {
    expect(move("push", [20, 80], 0, 85, 10)).toEqual({
      thumbs: [85, 95],
      index: 0,
    });
    expect(move("push", [20, 80], 0, 100, 10)).toEqual({
      thumbs: [90, 100],
      index: 0,
    });
    expect(move("push", [20, 80], 1, 0, 10)).toEqual({
      thumbs: [0, 10],
      index: 1,
    });
  });

  it("swaps once the thumb passes the other", () => {
    expect(move("swap", [20, 80], 0, 75, 10)).toEqual({
      thumbs: [70, 80],
      index: 0,
    });
    expect(move("swap", [20, 80], 0, 90)).toEqual({
      thumbs: [80, 90],
      index: 1,
    });
    expect(move("swap", [20, 80], 0, 85, 10)).toEqual({
      thumbs: [75, 85],
      index: 1,
    });
    expect(move("swap", [20, 80], 1, 10, 10)).toEqual({
      thumbs: [10, 20],
      index: 0,
    });
  });

  it("only moves onto marks when stepping by marks", () => {
    const values = linear({
      step: "marks",
      marks: [0, 25, 50, 75, 100].map((value) => ({ value })),
    });
    expect(move("none", [25, 75], 0, 100, 10, values).thumbs).toEqual([50, 75]);
    expect(move("push", [25, 75], 0, 75, 10, values).thumbs).toEqual([75, 100]);
  });
});

describe("fractionAlongTrack", () => {
  const rect = { left: 100, bottom: 400, width: 220, height: 220 };
  const at = (point: { x: number; y: number }, options = {}) =>
    fractionAlongTrack({
      point,
      rect,
      inset: 10,
      vertical: false,
      reversed: false,
      ...options,
    });

  it("measures along the thumb's travel, inside the inset", () => {
    expect(at({ x: 110, y: 0 })).toBe(0);
    expect(at({ x: 210, y: 0 })).toBe(0.5);
    expect(at({ x: 310, y: 0 })).toBe(1);
    expect(at({ x: 0, y: 0 })).toBe(0);
    expect(at({ x: 999, y: 0 })).toBe(1);
  });

  it("measures from the bottom when vertical and from the right when reversed", () => {
    expect(at({ x: 0, y: 390 }, { vertical: true })).toBe(0);
    expect(at({ x: 0, y: 190 }, { vertical: true })).toBe(1);
    expect(at({ x: 110, y: 0 }, { reversed: true })).toBe(1);
  });
});

describe("applyOverride", () => {
  const apply = (override: unknown, thumbs: number[]) =>
    applyOverride({ override, thumbs, min: 0, max: 100 });

  it("keeps the thumbs when nothing is returned", () => {
    expect(apply(undefined, [40])).toEqual([40]);
    expect(apply(null, [40])).toEqual([40]);
    expect(apply(null, [20, 60])).toEqual([20, 60]);
  });

  it("uses a returned value, kept within the range and in order", () => {
    expect(apply(55, [40])).toEqual([55]);
    expect(apply(140, [40])).toEqual([100]);
    expect(apply([70, 30], [20, 60])).toEqual([30, 70]);
  });

  it("ignores a value of the wrong shape", () => {
    expect(apply(Number.NaN, [40])).toEqual([40]);
    expect(apply(50, [20, 60])).toEqual([20, 60]);
    expect(apply([10, 20], [40])).toEqual([40]);
  });

  it("ignores a value that is neither a number nor a list of them", () => {
    expect(apply(Promise.resolve(), [40])).toEqual([40]);
    expect(apply(true, [40])).toEqual([40]);
    expect(apply("55", [40])).toEqual([40]);
    expect(apply({ value: 55 }, [40])).toEqual([40]);
    expect(apply(["30", 70], [20, 60])).toEqual([20, 60]);
  });
});

describe("endLabelContent", () => {
  const percent = (value: number) => `${value}%`;
  const unformatted = () => undefined;

  it("shows the bound for true, formatted where a format is set", () => {
    expect(endLabelContent({ label: true, bound: 100, format: percent })).toBe(
      "100%",
    );
    expect(
      endLabelContent({ label: true, bound: 100, format: unformatted }),
    ).toBe(100);
    expect(
      endLabelContent({ label: true, bound: 0, format: unformatted }),
    ).toBe(0);
  });

  it("shows given content as it is, including zero", () => {
    expect(
      endLabelContent({ label: "Slower", bound: 0, format: percent }),
    ).toBe("Slower");
    expect(endLabelContent({ label: 0, bound: 50, format: percent })).toBe(0);
  });

  it("shows nothing for content React would not render", () => {
    for (const label of [undefined, null, false, ""]) {
      expect(endLabelContent({ label, bound: 0, format: percent })).toBeNull();
    }
  });
});
