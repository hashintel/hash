import { describe, expect, it } from "vitest";

import {
  anchorY,
  arrowheadPoints,
  connectorPath,
  nextScrollTop,
} from "./integration-connectors-util";

describe("connectorPath", () => {
  it("puts both control points halfway across, level with their ends", () => {
    expect(connectorPath({ x: 0, y: 10 }, { x: 100, y: 60 })).toBe(
      "M0,10 C50,10 50,60 100,60",
    );
  });

  it("loops out and back when the end is to the left of the start", () => {
    expect(connectorPath({ x: 100, y: 0 }, { x: 0, y: 0 })).toBe(
      "M100,0 C162.5,0 -62.5,0 0,0",
    );
  });
});

describe("arrowheadPoints", () => {
  it("lists the corners of a triangle whose tip is at the point given", () => {
    expect(arrowheadPoints({ x: 100, y: 50 }, { length: 7, width: 6 })).toBe(
      "93,47 100,50 93,53",
    );
  });
});

describe("nextScrollTop", () => {
  // A view 400 tall, scrolled 1000 down, with boxes placed as it is.
  const view = { top: 100, bottom: 500 };
  const next = (tops: number[], align: "start" | "nearest" = "start") =>
    nextScrollTop({
      boxes: tops.map((top) => ({ top, bottom: top + 40 })),
      view,
      scrollTop: 1000,
      align,
    });

  it("gives nothing when every box is in view", () => {
    expect(next([100, 300, 460])).toBeUndefined();
    expect(next([])).toBeUndefined();
  });

  it("goes to the first box below the view", () => {
    expect(next([150, 700, 900])).toBe(1600);
  });

  it("passes over a box that is below the top of the view but in it", () => {
    expect(next([100, 300, 900])).toBe(1800);
  });

  it("goes back to the first box out of view when none is further down", () => {
    expect(next([-700, -300, 100])).toBe(200);
    expect(next([-700, 100, 300])).toBe(200);
  });

  it("counts a box that is cut off by the bottom of the view as out of it", () => {
    expect(next([100, 480])).toBe(1380);
  });

  it("moves only as far as a box below the view needs, when asked for the nearest", () => {
    expect(next([150, 700], "nearest")).toBe(1240);
    expect(next([-300, 150], "nearest")).toBe(600);
  });
});

describe("anchorY", () => {
  const view = { top: 100, bottom: 500 };
  const anchor = (top: number, height = 300) =>
    anchorY({
      box: { top, bottom: top + height },
      view,
      offset: 21,
      inset: 12,
    });

  it("sits at the offset while that point is in view", () => {
    expect(anchor(150)).toBe(171);
  });

  it("stays just below the top of the view once the offset has scrolled above it", () => {
    expect(anchor(0)).toBe(112);
  });

  it("leaves with the bottom of the box", () => {
    expect(anchor(-200)).toBe(88);
    expect(anchor(-1000)).toBe(-712);
  });

  it("keeps its place in a box that is below the view", () => {
    expect(anchor(900)).toBe(921);
  });
});
