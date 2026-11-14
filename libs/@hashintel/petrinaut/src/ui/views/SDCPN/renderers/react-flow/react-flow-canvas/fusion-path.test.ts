import { describe, expect, it } from "vitest";

import { fusionPath } from "./fusion-path";

const rightward = { x: 1, y: 0 };
const leftward = { x: -1, y: 0 };
const card = { left: 0, right: 100, top: 0, bottom: 100 };

describe("fusionPath", () => {
  it("leaves and reaches a pin level, and turns half-way", () => {
    expect(
      fusionPath(
        { x: 0, y: 0, heading: rightward },
        { x: 100, y: 40, heading: rightward },
      ),
    ).toEqual({
      path: "M 0,0 C 50,0 50,40 100,40",
      middle: { x: 50, y: 20 },
    });
  });

  it("runs on a little before it turns to an end straight above", () => {
    expect(
      fusionPath(
        { x: 0, y: 0, heading: rightward },
        { x: 0, y: -200, heading: leftward },
      ).path,
    ).toBe("M 0,0 C 30,0 30,-200 0,-200");
  });

  it("crosses a junction on the junction's heading, in and out", () => {
    const heading = { x: 0.6, y: -0.8 };
    const junction = { x: 300, y: -100, heading };
    const into = fusionPath({ x: 0, y: 0, heading: rightward }, junction);
    const out = fusionPath(junction, { x: 600, y: -300, heading: rightward });

    // The last control point of the line in, the junction and the first
    // control point of the line out lie on one straight line.
    expect(into.path).toBe("M 0,0 C 150,0 222,4 300,-100");
    expect(out.path).toBe("M 300,-100 C 402,-236 450,-300 600,-300");
    const slope = (x: number, y: number) => (y - junction.y) / (x - junction.x);
    expect(slope(222, 4)).toBeCloseTo(heading.y / heading.x);
    expect(slope(402, -236)).toBeCloseTo(heading.y / heading.x);
  });

  it("comes round the card of a pin whose other end lies behind it", () => {
    // Out of the card's right-hand side, to a point up and to the left:
    // a half-turn to the corner over the pin, then on from there.
    expect(
      fusionPath(
        { x: 100, y: 50, heading: rightward, card },
        { x: -200, y: -150, heading: leftward },
      ).path,
    ).toBe("M 100,50 C 142,50 142,-20 100,-20 C -50,-20 -50,-150 -200,-150");
    // To a point below the card, the line goes under it.
    expect(
      fusionPath(
        { x: 100, y: 50, heading: rightward, card },
        { x: -200, y: 300, heading: leftward },
      ).path,
    ).toMatch(/^M 100,50 C 142,50 142,120 100,120 C /);
  });

  it("runs along a card to its far corner before it turns to an end level with it", () => {
    expect(
      fusionPath(
        { x: 100, y: 50, heading: rightward, card },
        { x: -200, y: 50, heading: leftward },
      ).path,
    ).toBe(
      "M 100,50 C 142,50 142,-20 100,-20 L -20,-20 C -110,-20 -110,50 -200,50",
    );
  });

  it("keeps a line that reaches a card outside the ones that leave it", () => {
    // Into the card's left-hand side from a point to its right: along the
    // top from the far corner, further out than a line that leaves.
    expect(
      fusionPath(
        { x: 400, y: 50, heading: leftward },
        { x: 0, y: 50, heading: rightward, card },
      ).path,
    ).toBe(
      "M 400,50 C 267,50 267,-34 134,-34 L 0,-34 C -50.4,-34 -50.4,50 0,50",
    );
  });

  it("goes straight to an end that lies ahead, card or not", () => {
    expect(
      fusionPath(
        { x: 100, y: 50, heading: rightward, card },
        { x: 300, y: 50, heading: rightward },
      ).path,
    ).toBe("M 100,50 C 200,50 200,50 300,50");
  });
});
