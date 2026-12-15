import { describe, expect, it } from "vitest";

import { eventRunDraw, threefry2x32 } from "./threefry";

const hex = (words: readonly number[]) =>
  words.map((word) => word.toString(16).padStart(8, "0"));

describe("threefry2x32", () => {
  // The known-answer vectors Random123 ships for Threefry 2x32 at 20 rounds.
  it("gives the published answers", () => {
    expect(hex(threefry2x32([0, 0], [0, 0]))).toEqual(["6b200159", "99ba4efe"]);
    expect(
      hex(threefry2x32([0xffffffff, 0xffffffff], [0xffffffff, 0xffffffff])),
    ).toEqual(["1cb996fc", "bb002be7"]);
    expect(
      hex(threefry2x32([0x13198a2e, 0x03707344], [0x243f6a88, 0x85a308d3])),
    ).toEqual(["c4923a9c", "483df7a0"]);
  });
});

describe("eventRunDraw", () => {
  it("gives every run of every seed a stream of its own", () => {
    const draws = new Set<number>();
    for (const seed of [1, 2]) {
      for (let runIndex = 0; runIndex < 64; runIndex++) {
        for (let draw = 0; draw < 64; draw++) {
          draws.add(eventRunDraw(seed, runIndex, draw));
        }
      }
    }
    // 8192 draws of 32 bits collide about 0.008 times by chance.
    expect(draws.size).toBe(2 * 64 * 64);
  });

  it("repeats a draw for the same seed, run and position", () => {
    expect(eventRunDraw(42, 7, 3)).toBe(eventRunDraw(42, 7, 3));
  });
});
