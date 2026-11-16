import { describe, expect, it } from "vitest";

import { layOutJunction } from "./fusion-junction-layout";

describe("layOutJunction", () => {
  it("puts the dot halfway from the departures to the arrivals, heading that way", () => {
    const { position, heading } = layOutJunction(
      [
        { x: -300, y: -900 },
        { x: -300, y: -700 },
      ],
      [{ x: 300, y: -400 }],
      [],
    );

    // The departures' middle is 800 up, the arrival 400 up: the dot is in
    // the middle, across and down.
    expect(position).toEqual({ x: 0, y: -600 });
    const length = Math.hypot(600, 400);
    expect(heading.x).toBeCloseTo(600 / length);
    expect(heading.y).toBeCloseTo(400 / length);
  });

  it("puts the dot between the ends a line reaches without turning back", () => {
    // One arrival lies ahead of the departure and one behind it: the dot
    // goes between the departure and the arrival ahead.
    expect(
      layOutJunction(
        [{ x: 100, y: -600 }],
        [
          { x: 700, y: -600 },
          { x: -900, y: -900 },
        ],
        [],
      ),
    ).toEqual({ position: { x: 400, y: -600 }, heading: { x: 1, y: 0 } });
  });

  it("puts the dot a step past ends that are all on one side of it", () => {
    expect(
      layOutJunction(
        [
          { x: 100, y: -900 },
          { x: 300, y: -700 },
          { x: -100, y: -500 },
        ],
        [],
        [],
      ),
    ).toEqual({ position: { x: 300 + 72, y: -700 }, heading: { x: 1, y: 0 } });
  });

  it("moves the dot off a node it would sit on", () => {
    // Halfway from the departures to the arrival is the origin, where a
    // node sits: the dot moves off it, upward.
    const node = { position: { x: 0, y: 0 }, width: 100, height: 60 };

    expect(
      layOutJunction(
        [
          { x: -300, y: -100 },
          { x: -300, y: 100 },
        ],
        [{ x: 300, y: 0 }],
        [node],
      ).position,
    ).toEqual({ x: 0, y: -(node.height / 2 + 28) });
  });
});
