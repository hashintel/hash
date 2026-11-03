import { describe, expect, it } from "vitest";

import { diffLines, hunksOf } from "./line-diff";

describe("diffLines", () => {
  it("finds the changed line between kept ones", () => {
    expect(diffLines("a\nb\nc\n", "a\nB\nc\n")).toEqual([
      { kind: "same", text: "a", line: 1 },
      { kind: "removed", text: "b", line: 2 },
      { kind: "added", text: "B", line: 2 },
      { kind: "same", text: "c", line: 3 },
    ]);
  });

  it("treats an empty side as all added", () => {
    expect(diffLines("", "x\n")).toEqual([
      { kind: "added", text: "x", line: 1 },
    ]);
  });
});

describe("hunksOf", () => {
  it("keeps context around each change and drops the rest", () => {
    const before = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
    const after = "1\nTWO\n3\n4\n5\n6\n7\n8\nNINE\n";
    const hunks = hunksOf(diffLines(before, after), 1);
    expect(
      hunks.map((hunk) => hunk.lines.map((line) => line.text).join(",")),
    ).toEqual(["1,2,TWO,3", "8,9,NINE"]);
  });
});
