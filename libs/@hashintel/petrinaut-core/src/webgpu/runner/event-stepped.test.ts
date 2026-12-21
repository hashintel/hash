import { describe, expect, it } from "vitest";

import {
  catchUpDispatchLimit,
  lastSamplePeriod,
  MAX_CATCH_UP_EVENTS,
} from "./event-stepped";

describe("catchUpDispatchLimit", () => {
  it("allows the same events whatever the size of a dispatch", () => {
    for (const eventsPerDispatch of [1, 16, 2048]) {
      const limit = catchUpDispatchLimit(eventsPerDispatch);
      expect(limit * eventsPerDispatch).toBeGreaterThanOrEqual(
        MAX_CATCH_UP_EVENTS,
      );
      expect((limit - 1) * eventsPerDispatch).toBeLessThan(MAX_CATCH_UP_EVENTS);
    }
  });

  it("lets a run of 5000 events finish one event at a time", () => {
    expect(catchUpDispatchLimit(1)).toBeGreaterThan(5000);
  });
});

describe("lastSamplePeriod", () => {
  it("is what is left of the run after the whole periods", () => {
    expect(
      lastSamplePeriod({ endTime: 0.25, frameLimit: 3, samplePeriod: 0.1 }),
    ).toBeCloseTo(0.05, 12);
    expect(
      lastSamplePeriod({ endTime: 10, frameLimit: 4, samplePeriod: 3 }),
    ).toBe(1);
  });

  it("is a whole period when the run ends on a sample", () => {
    expect(
      lastSamplePeriod({ endTime: 0.3, frameLimit: 3, samplePeriod: 0.1 }),
    ).toBeCloseTo(0.1, 12);
    expect(
      lastSamplePeriod({ endTime: 12, frameLimit: 4, samplePeriod: 3 }),
    ).toBe(3);
  });

  it("is never longer than a period, nor negative", () => {
    expect(
      lastSamplePeriod({ endTime: 5, frameLimit: 3, samplePeriod: 0.1 }),
    ).toBe(0.1);
    expect(
      lastSamplePeriod({ endTime: 0, frameLimit: 1, samplePeriod: 0.1 }),
    ).toBe(0);
  });

  it("is a whole period without an end time", () => {
    expect(
      lastSamplePeriod({
        endTime: undefined,
        frameLimit: 3,
        samplePeriod: 0.1,
      }),
    ).toBe(0.1);
  });
});
