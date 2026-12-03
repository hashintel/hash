import { describe, expect, it } from "vitest";

import { neverFalling } from "./never-falling";

describe("the closest values that never fall", () => {
  it("keeps values that never fall", () => {
    expect(neverFalling([1, 2, 2, 5])).toEqual([1, 2, 2, 5]);
    expect(neverFalling([])).toEqual([]);
  });

  it("replaces a run that falls by its mean", () => {
    expect(neverFalling([3, 1])).toEqual([2, 2]);
    expect(neverFalling([0, 4, 3, 2, 10])).toEqual([0, 3, 3, 3, 10]);
  });

  it("joins a run with the values before it that it would fall below", () => {
    expect(neverFalling([3, 3, 4, 0])).toEqual([2.5, 2.5, 2.5, 2.5]);
    expect(neverFalling([2, 3, 4, 2])).toEqual([2, 3, 3, 3]);
  });
});
