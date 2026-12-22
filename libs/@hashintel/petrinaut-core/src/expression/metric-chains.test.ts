import { describe, expect, it } from "vitest";

import { metricChains } from "./metric-chains";

const chainsOf = (reads: Record<string, string[]>) =>
  metricChains((name) => reads[name] ?? []);

const whole = (...names: string[]) => ({ names, cut: false });

describe("metricChains", () => {
  it("gives no chain where reading ends", () => {
    const { chainFrom } = chainsOf({ A: ["B", "C"], B: ["C"], C: [] });
    expect(chainFrom("B", "A")).toBeNull();
    expect(chainFrom("C", "B")).toBeNull();
    expect(chainFrom("A", undefined)).toBeNull();
  });

  it("gives the circle a metric is on, from the metric that reads it", () => {
    const { chainFrom } = chainsOf({ Ping: ["Pong"], Pong: ["Ping"] });
    expect(chainFrom("Ping", undefined)).toEqual(whole("Ping", "Pong", "Ping"));
    expect(chainFrom("Pong", "Ping")).toEqual(whole("Ping", "Pong", "Ping"));
  });

  it("gives the way to a circle further on", () => {
    const { chainFrom } = chainsOf({
      A: ["B"],
      B: ["E", "C"],
      C: ["D"],
      D: ["C"],
      E: [],
    });
    expect(chainFrom("B", "A")).toEqual(whole("A", "B", "C", "D", "C"));
    expect(chainFrom("E", "B")).toBeNull();
  });

  it("reads a metric that reads itself as a circle", () => {
    const { chainFrom } = chainsOf({ A: ["A"], B: ["A"] });
    expect(chainFrom("A", "B")).toEqual(whole("B", "A", "A"));
  });

  it("gives the way back to a reader whose text reads a metric its kept reads leave out", () => {
    const { chainFrom } = chainsOf({ A: [], B: ["D", "C"], C: ["A"], D: [] });
    expect(chainFrom("B", "A")).toEqual(whole("A", "B", "C", "A"));
    expect(chainFrom("D", "A")).toBeNull();
    expect(chainFrom("B", "Elsewhere")).toBeNull();
  });

  it("walks what a metric reads once, however many chains are asked for, and nothing it does not read", () => {
    const length = 100_000;
    let asked = 0;
    const { chainFrom } = metricChains((name) => {
      asked += 1;
      const next = `M${Number(name.slice(1)) + 1}`;
      return name === `M${length - 1}` ? [] : Array<string>(20).fill(next);
    });
    expect(chainFrom("M99000", undefined)).toBeNull();
    expect(asked).toBe(1000);

    const started = Date.now();
    for (let index = 0; index < 1000; index++) {
      chainFrom(`M${index}`, undefined);
    }
    expect(chainFrom("M1", "M0")).toBeNull();
    expect(asked).toBe(length);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("cuts the chain it gives for a long circle, for each metric on it", () => {
    const length = 100_000;
    const { chainFrom } = metricChains((name) => [
      `M${(Number(name.slice(1)) + 1) % length}`,
    ]);
    const started = Date.now();
    let named = 0;
    for (let index = 0; index < length; index++) {
      named += chainFrom(`M${index}`, undefined)?.names.length ?? 0;
    }
    expect(named).toBe(10 * length);
    expect(chainFrom("M1", "M0")).toEqual({
      names: Array.from({ length: 10 }, (_, index) => `M${index}`),
      cut: true,
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
