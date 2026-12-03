import { describe, expect, it } from "vitest";

import {
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
  resolveArcRoutingSettings,
} from "./settings";

describe("arc routing settings read from storage", () => {
  it("are the defaults for anything that is no object", () => {
    for (const stored of [undefined, null, 12, "wide", []]) {
      expect(resolveArcRoutingSettings(stored)).toEqual(
        defaultArcRoutingSettings,
      );
    }
  });

  it("keep the values in range, and fill in the rest", () => {
    expect(resolveArcRoutingSettings({ spacing: 24, lean: 0 })).toEqual({
      ...defaultArcRoutingSettings,
      spacing: 24,
      lean: 0,
    });
  });

  it("bring a value outside its range to the nearest one inside", () => {
    const { spacing, sidePreference } = resolveArcRoutingSettings({
      spacing: 4000,
      sidePreference: -1,
    });
    expect(spacing).toBe(arcRoutingSettingRanges.spacing.max);
    expect(sidePreference).toBe(0);
  });

  it("take the default for a value that is no number", () => {
    expect(
      resolveArcRoutingSettings({ fan: "wide", maxTurn: Number.NaN }),
    ).toEqual(defaultArcRoutingSettings);
  });

  it("have every default inside its range", () => {
    for (const [key, { min, max }] of Object.entries(arcRoutingSettingRanges)) {
      const value =
        defaultArcRoutingSettings[key as keyof typeof arcRoutingSettingRanges];
      expect(value).toBeGreaterThanOrEqual(min);
      expect(value).toBeLessThanOrEqual(max);
    }
  });
});
