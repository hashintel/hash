import { describe, expect, it } from "vitest";

import { catchUpDispatchLimit, MAX_CATCH_UP_EVENTS } from "./event-stepped";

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
