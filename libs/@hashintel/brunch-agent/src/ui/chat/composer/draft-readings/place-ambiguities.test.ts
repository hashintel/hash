import { describe, expect, test } from "vitest";

import { placeAmbiguities } from "./place-ambiguities";

const directive = ":place[Queue]{name=4f0c7c9e-0000-4000-8000-00000000a001}";

/** One run per line, as the editor holds a draft without references. */
const linesOf = (draft: string) => {
  let start = 0;
  return draft.split("\n").map((text, index) => {
    const run = { key: `line-${index}`, start, text };
    start += text.length + 1;
    return run;
  });
};

const readings = ["first meaning", "second meaning"];

describe("placeAmbiguities", () => {
  test("places a quote found once, whole, in one run", () => {
    const draft = "Does the repair include recovery?";
    expect(
      placeAmbiguities(draft, linesOf(draft), [{ quote: "repair", readings }]),
    ).toEqual([
      {
        quote: "repair",
        readings,
        index: 0,
        start: 9,
        end: 15,
        key: "line-0",
        offset: 9,
      },
    ]);
  });

  test("counts offsets from the run on a later line", () => {
    const draft = "first line\nthe queue grows";
    const [placed] = placeAmbiguities(draft, linesOf(draft), [
      { quote: "queue", readings },
    ]);
    expect(placed).toMatchObject({ start: 15, key: "line-1", offset: 4 });
  });

  test("leaves out a missing or repeated quote", () => {
    const draft = "the queue feeds the queue";
    expect(
      placeAmbiguities(draft, linesOf(draft), [
        { quote: "queue", readings },
        { quote: "buffer", readings },
      ]),
    ).toEqual([]);
  });

  test("leaves out a quote in, across, or repeated by a reference", () => {
    const before = "How long in ";
    const draft = `${before}${directive} grows`;
    const runs = [
      { key: "a", start: 0, text: before },
      {
        key: "b",
        start: before.length + directive.length,
        text: " grows",
      },
    ];
    expect(
      placeAmbiguities(draft, runs, [
        // Inside the reference's directive.
        { quote: "Queue", readings },
        // Across the reference.
        { quote: `in ${directive.slice(0, 6)}`, readings },
      ]),
    ).toEqual([]);

    // Once in the words, once in the reference: not unique in the draft.
    const repeated = `Queue at ${directive}`;
    expect(
      placeAmbiguities(
        repeated,
        [{ key: "a", start: 0, text: "Queue at " }],
        [{ quote: "Queue", readings }],
      ),
    ).toEqual([]);
  });

  test("leaves out a quote across lines", () => {
    const draft = "the queue\ngrows";
    expect(
      placeAmbiguities(draft, linesOf(draft), [
        { quote: "queue\ngrows", readings },
      ]),
    ).toEqual([]);
  });

  test("places an exact quote as the host copied it, without reading words", () => {
    const draft = "queues grow";
    expect(
      placeAmbiguities(draft, linesOf(draft), [{ quote: "queue", readings }]),
    ).toMatchObject([{ start: 0, end: 5 }]);
  });

  test("leaves out a quote that overlaps itself in the draft", () => {
    const draft = "aaa";
    expect(
      placeAmbiguities(draft, linesOf(draft), [{ quote: "aa", readings }]),
    ).toEqual([]);
  });

  test("leaves out both of two overlapping quotes and keeps a disjoint one", () => {
    const draft = "the repair time and recovery";
    const placed = placeAmbiguities(draft, linesOf(draft), [
      { quote: "repair time", readings },
      { quote: "time and", readings },
      { quote: "recovery", readings },
    ]);
    expect(placed.map((ambiguity) => ambiguity.quote)).toEqual(["recovery"]);
    expect(placed[0]?.index).toBe(2);
  });
});
