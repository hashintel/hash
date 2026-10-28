import { describe, expect, it } from "vitest";

import {
  defaultDistribution,
  density,
  describeDistribution,
  distributionCode,
  distributionError,
  familiesFor,
  plotRange,
  withParameter,
  withSdPercent,
  withSdPercentValue,
} from "./distribution";

describe("distribution", () => {
  it("offers whole-number families to whole-number values only", () => {
    expect(familiesFor("whole")).toEqual([
      "poisson",
      "binomial",
      "uniformInteger",
    ]);
    expect(familiesFor("real")).not.toContain("poisson");
  });

  it("integrates a normal density to about 1 over its plot range", () => {
    const normal = defaultDistribution("normal");
    const [from, to] = plotRange(normal);
    const steps = 2000;
    let area = 0;
    for (let i = 0; i < steps; i++) {
      area += density(normal, from + ((i + 0.5) * (to - from)) / steps);
    }
    expect(area * ((to - from) / steps)).toBeCloseTo(1, 2);
  });

  it("sums a Poisson's probabilities to about 1", () => {
    const poisson = { ...defaultDistribution("poisson"), parameters: [4] };
    let total = 0;
    for (let k = 0; k <= 40; k++) {
      total += density(poisson, k);
    }
    expect(total).toBeCloseTo(1, 6);
  });

  it("widens the plot to hold a max beyond the support", () => {
    const normal = { ...defaultDistribution("normal"), max: 100 };
    expect(plotRange(normal)[1]).toBe(100);
  });

  it("writes a distribution as kernel code, clamped to its limits", () => {
    expect(
      distributionCode({
        family: "lognormal",
        parameters: [0, 0.5],
        min: 0,
        max: 4.482,
      }),
    ).toBe(
      "return Distribution.Lognormal(0, 0.5)\n  // Kept between the min and max values.\n  .map((x) => Math.min(Math.max(x, 0), 4.482));",
    );
  });

  it("reads as one line and reports a bad set-up", () => {
    const lognormal = {
      family: "lognormal" as const,
      parameters: [1, 50],
      min: 0,
      max: 6.5,
    };
    expect(describeDistribution(lognormal)).toBe(
      "X ~ Lognormal(μ = 1, σ² = 2500), 0 < X < 6.5",
    );
    expect(describeDistribution({ ...lognormal, min: null })).toBe(
      "X ~ Lognormal(μ = 1, σ² = 2500), X < 6.5",
    );
    expect(distributionError({ ...lognormal, parameters: [1, -1] })).toBe(
      "The sigma must be at least 0.",
    );
    expect(distributionError({ ...lognormal, min: 7 })).toBe(
      "The min value must be below the max value.",
    );
  });

  it("keeps a Normal's percentage spread in step with its mean", () => {
    const normal = {
      family: "normal" as const,
      parameters: [500, 50],
      min: null,
      max: null,
    };
    const percent = withSdPercent(normal, true);
    expect(percent.sdPercent).toBe(10);
    expect(percent.parameters).toEqual([500, 50]);

    const twenty = withSdPercentValue(percent, 20);
    expect(twenty.parameters).toEqual([500, 100]);
    // Limits the user never set follow the parameters (mean ± 4 sd).
    expect(describeDistribution(twenty)).toBe(
      "X ~ N(μ = 500, σ = 20% · μ), 100 < X < 900",
    );
    const fixed = { ...twenty, min: 0, max: 2, limitsSet: true };
    expect(withParameter(fixed, 0, 800)).toMatchObject({ min: 0, max: 2 });

    expect(withParameter(twenty, 0, 800).parameters).toEqual([800, 160]);
    expect(withParameter(normal, 0, 800).parameters).toEqual([800, 50]);

    const off = withSdPercent(twenty, false);
    expect(off.sdPercent).toBeNull();
    expect(off.parameters).toEqual([500, 100]);
  });
});
