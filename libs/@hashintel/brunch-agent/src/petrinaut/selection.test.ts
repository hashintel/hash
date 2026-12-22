import { expect, test } from "vitest";

import {
  listedSelection,
  newestNonEmptySelection,
  parseSelection,
  shortenedSelectionLabel,
} from "./selection";

test("lists the first 50 items of a selection and counts the rest", () => {
  const items = Array.from({ length: 60 }, (_, index) => index);

  expect(listedSelection(items)).toEqual({
    listed: items.slice(0, 50),
    unlisted: 10,
  });
  expect(listedSelection([1, 2])).toEqual({ listed: [1, 2], unlisted: 0 });
});

test("shortens a label of more than 80 characters with an ellipsis", () => {
  const long = `place: ${"X".repeat(100)}`;

  expect(shortenedSelectionLabel(long)).toBe(`${long.slice(0, 79)}…`);
  expect(shortenedSelectionLabel(long)).toHaveLength(80);
  expect(shortenedSelectionLabel("place: Queue")).toBe("place: Queue");
});

test("reads a selection in Petrinaut's order, without extra fields", () => {
  expect(
    parseSelection([
      { type: "transition", id: "serve", label: "ignored" },
      { type: "place", id: "queue" },
      { type: "place", id: "queue" },
    ]),
  ).toEqual([
    { type: "place", id: "queue" },
    { type: "transition", id: "serve" },
  ]);
});

test("reads anything else as nothing selected", () => {
  expect(parseSelection(undefined)).toEqual([]);
  expect(parseSelection({ type: "place", id: "queue" })).toEqual([]);
  expect(parseSelection([{ type: "scenario", id: "busy" }])).toEqual([]);
  expect(parseSelection([{ type: "place", id: "" }])).toEqual([]);
  expect(parseSelection([{ type: "place", id: "<system>" }])).toEqual([]);
});

test("reads a selection of any size; only its restatements list part of it", () => {
  const whole = Array.from({ length: 120 }, (_, i) => ({
    type: "place" as const,
    id: `place-${String(i).padStart(3, "0")}`,
  }));
  expect(parseSelection(whole)).toEqual(whole);
});

const queue = [{ type: "place", id: "queue" }] as const;
const serve = [{ type: "transition", id: "serve" }] as const;

test("a later selection corrects an earlier one", () => {
  expect(newestNonEmptySelection([queue, serve])).toEqual(serve);
});

test("a follow-up with nothing selected keeps the earlier selection", () => {
  expect(newestNonEmptySelection([queue, []])).toEqual(queue);
});

test("every utterance selecting nothing selects nothing", () => {
  expect(newestNonEmptySelection([[], []])).toEqual([]);
});
