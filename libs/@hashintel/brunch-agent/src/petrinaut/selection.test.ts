import { expect, test } from "vitest";

import { newestNonEmptySelection, parseSelection } from "./selection";

test("reads a selection in Petrinaut's order, without extra fields", () => {
  expect(
    parseSelection([
      { type: "transition", id: "Serve", label: "ignored" },
      { type: "place", id: "Queue" },
      { type: "place", id: "Queue" },
    ]),
  ).toEqual([
    { type: "place", id: "Queue" },
    { type: "transition", id: "Serve" },
  ]);
});

test("reads anything else as nothing selected", () => {
  expect(parseSelection(undefined)).toEqual([]);
  expect(parseSelection({ type: "place", id: "Queue" })).toEqual([]);
  expect(parseSelection([{ type: "scenario", id: "Busy" }])).toEqual([]);
  expect(parseSelection([{ type: "place", id: "" }])).toEqual([]);
  expect(parseSelection([{ type: "place", id: "<system>" }])).toEqual([]);
});

test("reads a selection of any size; only its restatements list part of it", () => {
  const whole = Array.from({ length: 120 }, (_, i) => ({
    type: "place" as const,
    id: `Place${String(i).padStart(3, "0")}`,
  }));
  expect(parseSelection(whole)).toEqual(whole);
});

const queue = [{ type: "place", id: "Queue" }] as const;
const serve = [{ type: "transition", id: "Serve" }] as const;

test("a later selection corrects an earlier one", () => {
  expect(newestNonEmptySelection([queue, serve])).toEqual(serve);
});

test("a follow-up with nothing selected keeps the earlier selection", () => {
  expect(newestNonEmptySelection([queue, []])).toEqual(queue);
});

test("every utterance selecting nothing selects nothing", () => {
  expect(newestNonEmptySelection([[], []])).toEqual([]);
});
