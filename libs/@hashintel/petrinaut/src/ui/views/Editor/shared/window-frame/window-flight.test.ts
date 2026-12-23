import { expect, test } from "vitest";

import { flightKeyframes, flightTransform } from "./window-flight";

const origin = { left: 100, top: 300, width: 200, height: 150 };
const window = { left: 500, top: 100, width: 400, height: 300 };

test("the transform draws the window's box over its origin", () => {
  expect(flightTransform(origin, window)).toBe(
    "translate(-400px, 200px) scale(0.5, 0.5)",
  );
});

test("a window flies out of its origin and rests with no transform", () => {
  const [from, to] = flightKeyframes(origin, window, "out");

  expect(from).toMatchObject({
    transform: flightTransform(origin, window),
    transformOrigin: "0 0",
  });
  expect(to).toMatchObject({ transform: "none", opacity: 1 });
});

test("a window flies back into its origin and is gone there", () => {
  const [from, to] = flightKeyframes(origin, window, "back");

  expect(from).toMatchObject({ transform: "none", opacity: 1 });
  expect(to).toMatchObject({
    transform: flightTransform(origin, window),
    opacity: 0,
  });
});

test("a window with no origin in view fades where it is", () => {
  const [from, to] = flightKeyframes(null, window, "out");

  expect(from).toMatchObject({ transform: "scale(0.97)", opacity: 0 });
  expect(to).toMatchObject({ transform: "none", opacity: 1 });
});
