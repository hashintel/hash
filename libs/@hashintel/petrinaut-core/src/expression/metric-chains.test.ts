import { describe, expect, it } from "vitest";

import { metricChains } from "./metric-chains";

const chainsOf = (reads: Record<string, string[]>) =>
  metricChains(Object.keys(reads), (name) => reads[name] ?? []);

describe("metricChains", () => {
  it("gives no chain where reading ends", () => {
    const { chainFrom } = chainsOf({ A: ["B", "C"], B: ["C"], C: [] });
    expect(chainFrom("B", "A")).toBeNull();
    expect(chainFrom("C", "B")).toBeNull();
    expect(chainFrom("A", undefined)).toBeNull();
  });

  it("gives the circle a metric is on, from the metric that reads it", () => {
    const { chainFrom } = chainsOf({ Ping: ["Pong"], Pong: ["Ping"] });
    expect(chainFrom("Ping", undefined)).toEqual(["Ping", "Pong", "Ping"]);
    expect(chainFrom("Pong", "Ping")).toEqual(["Ping", "Pong", "Ping"]);
  });

  it("gives the way to a circle further on", () => {
    const { chainFrom } = chainsOf({
      A: ["B"],
      B: ["E", "C"],
      C: ["D"],
      D: ["C"],
      E: [],
    });
    expect(chainFrom("B", "A")).toEqual(["A", "B", "C", "D", "C"]);
    expect(chainFrom("E", "B")).toBeNull();
  });

  it("reads a metric that reads itself as a circle", () => {
    const { chainFrom } = chainsOf({ A: ["A"], B: ["A"] });
    expect(chainFrom("A", "B")).toEqual(["B", "A", "A"]);
  });

  it("gives the way back to a reader whose text reads a metric its kept reads leave out", () => {
    const { chainFrom } = chainsOf({ A: [], B: ["D", "C"], C: ["A"], D: [] });
    expect(chainFrom("B", "A")).toEqual(["A", "B", "C", "A"]);
    expect(chainFrom("D", "A")).toBeNull();
    expect(chainFrom("B", "Elsewhere")).toBeNull();
  });

  it("walks a long chain once, however often a metric is read and however many chains are asked for", () => {
    const length = 100_000;
    const names = Array.from({ length }, (_, index) => `M${index}`);
    let asked = 0;
    const { chainFrom } = metricChains(names, (name) => {
      asked += 1;
      const next = `M${Number(name.slice(1)) + 1}`;
      return name === `M${length - 1}` ? [] : Array<string>(20).fill(next);
    });
    const started = Date.now();
    for (const name of names.slice(0, 1000)) {
      expect(chainFrom(name, undefined)).toBeNull();
    }
    expect(chainFrom("M1", "M0")).toBeNull();
    expect(asked).toBe(length);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("finds a circle at the end of a long chain", () => {
    const length = 100_000;
    const names = Array.from({ length }, (_, index) => `M${index}`);
    const { chainFrom } = metricChains(names, (name) => [
      `M${(Number(name.slice(1)) + 1) % length}`,
    ]);
    const chain = chainFrom("M1", "M0");
    expect(chain).toHaveLength(length + 1);
    expect(chain?.at(-1)).toBe("M0");
  });
});
