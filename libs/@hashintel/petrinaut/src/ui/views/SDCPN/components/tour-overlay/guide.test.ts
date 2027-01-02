/** @vitest-environment jsdom */
import { expect, it } from "vitest";

import { createGuide } from "./guide";

import type { TourStep } from "../../../../tour/tour-player";
import type { Rect } from "@hashintel/petrinaut-core";

const box = (x: number) => ({ x, y: 0, width: 100, height: 100 });
const boxes = [box(0), box(300), box(600)];
/** Under the last box, with its centre at 650 across and 400 down. */
const card = { x: 510, y: 340, width: 280, height: 120 };

const setup = (gesture: TourStep["gesture"], animated = true) => {
  const dot = document.createElement("div");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const draw = createGuide({ dot, line });
  const step: TourStep = { text: "", items: [], gesture };
  const tour = { title: "Tour", steps: [step, step] };
  let shown = { key: "tour:1", tour, step, index: 0 };

  return {
    line,
    /** Starts the tour again: a new tour with the same steps. */
    startAgain: () => {
      shown = { ...shown, key: "tour:2", tour: { ...tour }, index: 0 };
    },
    goTo: (index: number) => {
      shown = { ...shown, index };
    },
    isDotShown: () => dot.hasAttribute("data-shown"),
    /** Where the dot is at `now`. */
    dotAt: (
      now: number,
      on: readonly ReturnType<typeof box>[] = boxes,
      beside: Rect = card,
    ) => {
      draw({ shown, boxes: on, card: beside, animated, now });

      return [...dot.style.transform.matchAll(/-?[\d.]+/gu)].map(Number);
    },
  };
};

it("flies from the card to the first object, and stays with it", () => {
  const { dotAt } = setup(undefined);

  expect(dotAt(0)).toEqual([650, 400]);
  const [x = 0, y = 0] = dotAt(1000);
  expect(x).toBeGreaterThan(100);
  expect(y).toBeLessThan(200);
  expect(dotAt(1016, [box(50)])[0]).toBeCloseTo(x + 50, 0);
});

it("stays with the object once it has landed, however far it moves", () => {
  const { dotAt } = setup("point");
  dotAt(0, [box(600)]);
  expect(dotAt(420, [box(600)])).toEqual([650, 112]);

  const landed = setup("point", false).dotAt(0, [box(0)]);
  expect(dotAt(436, [box(0)])).toEqual(landed);
});

it("lands on the side of the object that the card leaves uncovered", () => {
  const { dotAt } = setup("point", false);
  const over = (x: number, y: number) =>
    dotAt(0, [box(0)], { x, y, width: 280, height: 120 });

  // Under the object, over its lower part, over its upper part, and in the
  // middle of it.
  expect(over(-90, 140)).toEqual([50, 112]);
  expect(over(-90, 40)).toEqual([50, -12]);
  expect(over(-90, -60)).toEqual([50, 112]);
  expect(over(-90, -10)).toEqual([50, 112]);
});

it("traces over the objects in order, and lands beside the last", () => {
  const { dotAt } = setup("trace");
  dotAt(0);

  expect(dotAt(1000)).toEqual([50, 50]);
  expect(dotAt(2000)).toEqual([350, 50]);
  expect(dotAt(3000)).toEqual([650, 50]);
  expect(dotAt(4000)).toEqual([650, 112]);
  expect(dotAt(5000)).toEqual([650, 112]);
});

it("traces again when the tour starts again, and for the same step at another place", () => {
  const { dotAt, startAgain, goTo } = setup("trace");
  /** Where the dot is after each of five seconds from `start`. */
  const trace = (start: number) =>
    [0, 1000, 2000, 3000, 4000].map((time) => dotAt(start + time)).slice(1);
  const path = [
    [50, 50],
    [350, 50],
    [650, 50],
    [650, 112],
  ];
  expect(trace(0)).toEqual(path);

  startAgain();
  expect(trace(5000)).toEqual(path);

  goTo(1);
  expect(trace(10_000)).toEqual(path);
});

it("goes to its end at once without animations", () => {
  expect(setup("trace", false).dotAt(0)).toEqual([650, 112]);
});

it("surrounds the objects with a line in place of the dot", () => {
  const { line, dotAt, isDotShown } = setup("surround");
  dotAt(0);

  expect(line.getAttribute("d")).toMatch(/^M.*Z$/u);
  expect(isDotShown()).toBe(false);
});

it("shows nothing when none of the objects is on the canvas", () => {
  const { line, dotAt, isDotShown } = setup("point");
  dotAt(0);
  expect(isDotShown()).toBe(true);
  dotAt(16, []);

  expect(isDotShown()).toBe(false);
  expect(line.getAttribute("d")).toBe("");
});
