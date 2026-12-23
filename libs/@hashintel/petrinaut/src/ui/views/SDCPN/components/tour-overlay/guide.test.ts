/** @vitest-environment jsdom */
import { expect, it } from "vitest";

import { createGuide } from "./guide";

import type { TourStep } from "../../../../tour/tour-player";

const box = (x: number) => ({ x, y: 0, width: 100, height: 100 });
const boxes = [box(0), box(300), box(600)];
/** Under the last box. */
const card = { x: 650, y: 400 };

const setup = (gesture: TourStep["gesture"], animated = true) => {
  const dot = document.createElement("div");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const draw = createGuide({ dot, line });
  const step: TourStep = { text: "", items: [], gesture };

  return {
    line,
    isDotShown: () => dot.hasAttribute("data-shown"),
    /** Where the dot is at `now`. */
    dotAt: (now: number, on: readonly ReturnType<typeof box>[] = boxes) => {
      draw({ step, boxes: on, card, animated, now });

      return [...dot.style.transform.matchAll(/-?[\d.]+/gu)].map(Number);
    },
  };
};

it("flies from the card to the first object, and stays with it", () => {
  const { dotAt } = setup(undefined);

  expect(dotAt(0)).toEqual([card.x, card.y]);
  const [x = 0, y = 0] = dotAt(1000);
  expect(x).toBeGreaterThan(100);
  expect(y).toBeLessThan(200);
  expect(dotAt(1016, [box(50)])[0]).toBeCloseTo(x + 50, 0);
});

it("traces over the objects in order, and lands beside the last", () => {
  const { dotAt } = setup("trace");
  dotAt(0);

  expect(dotAt(1000)).toEqual([50, 50]);
  expect(dotAt(2000)).toEqual([350, 50]);
  expect(dotAt(3000)).toEqual([650, 112]);
  expect(dotAt(4000)).toEqual([650, 112]);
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
