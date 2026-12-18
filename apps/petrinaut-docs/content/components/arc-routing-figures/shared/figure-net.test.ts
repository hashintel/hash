import { describe, expect, it } from "vitest";

import { defaultArcRoutingSettings } from "@hashintel/petrinaut-core";

import { type FigureNode, headPath, linePath, routeNet } from "./figure-net";

const node = (
  id: string,
  kind: FigureNode["kind"],
  x: number,
  y: number,
): FigureNode => ({ id, kind, label: id, position: { x, y }, movable: true });

const nodes = [
  node("place", "place", 0, 0),
  node("transition", "transition", 400, 0),
  node("point", "point", 400, 300),
];

describe("the routed arcs of a figure", () => {
  it("run from the outline of one node to a tip short of the outline of the other", () => {
    const [arc] = routeNet(
      nodes,
      [{ id: "arc", from: "place", to: "transition" }],
      defaultArcRoutingSettings,
    );

    // The place is a circle 104 across, and the transition a box 180 wide.
    expect(arc?.line.curve.start).toEqual({ x: 52, y: 0 });
    expect(arc?.line.tip.x).toBeLessThan(310);
    expect(arc?.line.tip.x).toBeGreaterThan(300);
    expect(arc && linePath(arc.line)).toMatch(/^M52,0C/);
    expect(arc && headPath(arc.line)).toMatch(/Z$/);
  });

  it("are a pair when one runs each way between two nodes", () => {
    const placedWith = (stagger: number) =>
      routeNet(
        nodes,
        [
          { id: "there", from: "place", to: "transition" },
          { id: "back", from: "transition", to: "place" },
          { id: "aside", from: "place", to: "point" },
        ],
        { ...defaultArcRoutingSettings, stagger },
      ).map(({ placed }) => placed);
    const [there, back, aside] = placedWith(1.5);
    const [levelThere, levelBack, levelAside] = placedWith(0);

    // `stagger` turns the ends of a pair apart, and no other end.
    expect(there).not.toEqual(levelThere);
    expect(back).not.toEqual(levelBack);
    expect(aside).toEqual(levelAside);
  });

  it("end on a point, and leave out an arc whose node is missing", () => {
    const routed = routeNet(
      nodes,
      [
        { id: "to-point", from: "place", to: "point" },
        { id: "to-nothing", from: "place", to: "gone" },
      ],
      defaultArcRoutingSettings,
    );

    expect(routed.map(({ id }) => id)).toEqual(["to-point"]);
    expect(routed[0]?.line.tip).toEqual({ x: 400, y: 300 });
  });
});
