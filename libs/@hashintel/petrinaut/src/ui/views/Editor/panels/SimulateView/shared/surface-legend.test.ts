import { describe, expect, it } from "vitest";

import { BLUES_STOPS } from "../../../../../shared/color-ramp";
import {
  formatLegendValue,
  legendTicks,
  rampGradient,
  surfaceValueRange,
} from "./surface-legend";

describe("surfaceValueRange", () => {
  it("spans the sampled values", () => {
    expect(
      surfaceValueRange(
        new Map([
          ["0,0", 4],
          ["1,0", -2],
          ["0,1", 9],
        ]),
      ),
    ).toEqual({ min: -2, max: 9 });
  });

  it("is null without a value", () => {
    expect(surfaceValueRange(new Map())).toBeNull();
  });
});

describe("rampGradient", () => {
  it("runs the ramp's stops left to right, lightest first", () => {
    expect(rampGradient(BLUES_STOPS)).toBe(
      "linear-gradient(90deg, rgb(247, 251, 255) 0%, rgb(198, 219, 239) 25%, rgb(107, 174, 214) 50%, rgb(33, 113, 181) 75%, rgb(8, 48, 107) 100%)",
    );
  });
});

describe("formatLegendValue", () => {
  it("prints integers whole and other values to 4 significant digits without trailing zeros", () => {
    expect(formatLegendValue(60)).toBe("60");
    expect(formatLegendValue(65.4)).toBe("65.4");
    expect(formatLegendValue(0.05)).toBe("0.05");
    expect(formatLegendValue(-0.18)).toBe("-0.18");
    expect(formatLegendValue(12345.678)).toBe("12350");
    expect(formatLegendValue(1 / 3)).toBe("0.3333");
  });
});

describe("legendTicks", () => {
  it("numbers the bar with round values inside the range, ascending", () => {
    expect(legendTicks(-0.9, 0.9)).toEqual([-0.5, 0, 0.5]);
    expect(legendTicks(65.4, 76.1)).toEqual([67.5, 70, 72.5, 75]);
    expect(legendTicks(0, 1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it("falls back to the range ends when fewer than 2 round values fit", () => {
    expect(legendTicks(0.11, 0.19, 2)).toEqual([0.11, 0.19]);
  });

  it("numbers a flat range by its single value", () => {
    expect(legendTicks(3, 3)).toEqual([3]);
  });
});
