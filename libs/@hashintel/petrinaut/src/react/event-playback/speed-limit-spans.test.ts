import { describe, expect, it } from "vitest";

import { createSpeedLimitSpans } from "./speed-limit-spans";

import type { EventSimulation } from "@hashintel/petrinaut-core";

/** A run whose events hold the counts of `crate` and `truck` given. */
const runOf = (events: { time: number; crate: number; truck: number }[]) => {
  const read: number[] = [];
  const run = {
    findEventIndexAt: (time: number) =>
      events.findLastIndex((event) => event.time <= time),
    getEvent: (index: number) => events[index] ?? null,
    getEventState: (index: number) => {
      read.push(index);
      const event = events[index];
      return event
        ? {
            getPlaceTokenCount: (placeId: string) =>
              placeId === "crate" ? event.crate : event.truck,
          }
        : null;
    },
  } as unknown as Pick<
    EventSimulation,
    "getEvent" | "getEventState" | "findEventIndexAt"
  >;
  return { run, read };
};

describe("createSpeedLimitSpans", () => {
  const events = [
    { time: 0, crate: 0, truck: 1 },
    { time: 1, crate: 2, truck: 1 },
    { time: 2, crate: 1, truck: 0 },
    { time: 4, crate: 0, truck: 0 },
    { time: 6, crate: 1, truck: 0 },
  ];

  it("finds each stretch while a limited place holds a token", () => {
    const { run } = runOf(events);
    const find = createSpeedLimitSpans(run, ["crate", "truck"])(
      new Map([
        ["crate", 0.01],
        ["truck", 0.5],
      ]),
    );

    expect([...find(0, 10)]).toEqual([
      { start: 1, end: 4, speed: 0.01 },
      // Still holding at the last event: it has not ended yet.
      { start: 6, end: Infinity, speed: 0.01 },
      { start: 0, end: 2, speed: 0.5 },
    ]);
    expect([...find(4.5, 5.5)]).toEqual([]);
    expect([...find(3, 3)]).toEqual([{ start: 1, end: 4, speed: 0.01 }]);
  });

  it("leaves out a token that comes and goes at one time", () => {
    const { run } = runOf([
      { time: 0, crate: 0, truck: 0 },
      { time: 1, crate: 1, truck: 0 },
      { time: 1, crate: 0, truck: 0 },
      { time: 2, crate: 1, truck: 0 },
      { time: 3, crate: 0, truck: 0 },
    ]);
    const find = createSpeedLimitSpans(run, ["crate"])(
      new Map([["crate", 0.01]]),
    );
    expect([...find(0, 5)]).toEqual([{ start: 2, end: 3, speed: 0.01 }]);
  });

  it("reads the events only as far as a lookup reaches", () => {
    const { run, read } = runOf(events);
    const find = createSpeedLimitSpans(run, ["crate"])(
      new Map([["crate", 0.01]]),
    );

    // Up to 1.5 the stretch from 1 has not ended.
    expect([...find(0, 1.5)]).toEqual([
      { start: 1, end: Infinity, speed: 0.01 },
    ]);
    expect(read).toEqual([0, 1]);
    expect([...find(0, 5)]).toEqual([{ start: 1, end: 4, speed: 0.01 }]);
    expect(read).toEqual([0, 1, 2, 3]);
  });

  it("reads no event again when a limit changes its speed", () => {
    const { run, read } = runOf(events);
    const findAt = createSpeedLimitSpans(run, ["crate"]);

    expect([...findAt(new Map([["crate", 0.01]]))(0, 5)]).toEqual([
      { start: 1, end: 4, speed: 0.01 },
    ]);
    const readOnce = [...read];
    expect([...findAt(new Map([["crate", 0.5]]))(0, 5)]).toEqual([
      { start: 1, end: 4, speed: 0.5 },
    ]);
    expect(read).toEqual(readOnce);
  });
});
