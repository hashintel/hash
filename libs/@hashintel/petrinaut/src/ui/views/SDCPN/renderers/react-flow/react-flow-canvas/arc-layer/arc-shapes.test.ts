import { Position } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";

import {
  arcTipGap,
  classicNodeDimensions,
  compactNodeDimensions,
  defaultArcRoutingSettings as routing,
} from "@hashintel/petrinaut-core";

import {
  arcBase,
  nodes,
  scene,
  withArcs,
  withNodeAt,
} from "../scene.test-helpers";
import { fixedEndpoint } from "../shared/outline-arcs";
import { arcShapes, type PortEnds } from "./arc-shapes";
import * as geometry from "./arc-shapes/arc-geometry";

import type { CanvasArc, CanvasScene } from "../../../../canvas-scene";

const portEnds: PortEnds = new Map([
  [
    "port-input",
    { source: fixedEndpoint(650, 20, Position.Right), target: null },
  ],
  [
    "port-output",
    { source: null, target: fixedEndpoint(550, 20, Position.Left) },
  ],
]);

/** No arc has just lost a focus role. */
const none: ReadonlySet<string> = new Set();

const byId = (shapes: ReturnType<typeof arcShapes>) =>
  Object.fromEntries(shapes.list.map((shape) => [shape.id, shape]));

/**
 * Five nodes in a row, places and transitions in turn, with an arc from
 * each to the next: `arc-0` to `arc-3`, between `node-0` and `node-4`.
 */
const chain: CanvasScene = (() => {
  const [place, transition] = nodes;
  if (!place || !transition) {
    throw new Error("the test scene starts with a place and a transition");
  }
  const row = Array.from({ length: 5 }, (_, index) => ({
    ...(index % 2 === 0 ? place : transition),
    id: `node-${index}`,
    position: { x: index * 300, y: 0 },
  }));
  return {
    ...scene,
    nodes: row,
    arcs: row.slice(1).map((target, index) => ({
      ...arcBase,
      id: `arc-${index}`,
      sourceId: `node-${index}`,
      targetId: target.id,
    })),
  };
})();

describe("the shapes of a scene's arcs", () => {
  it.each([false, true])(
    "meets a lone arc in the middle of a side of its node, with compact nodes %s",
    (compactNodes) => {
      const size = (
        compactNodes ? compactNodeDimensions : classicNodeDimensions
      ).transition;
      const position = { x: size.width * 3, y: size.height * 3 };
      const { list } = arcShapes(
        {
          nodes: nodes.map((node) =>
            node.kind === "transition" ? { ...node, ...size, position } : node,
          ),
          arcs: [
            {
              ...arcBase,
              id: "input",
              sourceId: "place",
              targetId: "transition",
            },
          ],
        },
        new Map(),
        none,
        routing,
      );

      // The place is up and to the left, and an arc that arrives is drawn
      // to the left side.
      const leftSide = position.x - size.width / 2;
      const end = list[0]?.placed.target;
      expect(end?.point.x).toBeCloseTo(leftSide);
      expect(end?.point.y).toBeCloseTo(position.y);
      expect(end?.fromMiddle).toBeCloseTo(0);
      // The arc arrives at an angle, and its tip is the gap out from the
      // side, measured square to it.
      expect(end?.direction.y).toBeLessThan(0);
      expect(leftSide - (list[0]?.geometry.tip.x ?? 0)).toBeCloseTo(arcTipGap);
    },
  );

  it("places arcs on node outlines and component port arcs on the port's pin", () => {
    const shapes = byId(arcShapes(scene, portEnds, none, routing));

    // The place is a circle of radius 50 about the origin.
    const start = shapes.input?.geometry.curve.start;
    expect(Math.hypot(start?.x ?? 0, start?.y ?? 0)).toBeCloseTo(50);

    expect(shapes["port-input"]?.geometry.curve.start).toEqual({
      x: 650,
      y: 20,
    });
    // Short of the pin, on the side the pin sits on.
    expect(shapes["port-output"]?.geometry.tip).toEqual({
      x: 550 - arcTipGap,
      y: 20,
    });
  });

  it("routes two arcs that run opposite ways between two nodes as a pair", () => {
    const shapes = byId(arcShapes(scene, portEnds, none, routing));
    const level = byId(
      arcShapes(scene, portEnds, none, { ...routing, stagger: 0 }),
    );

    // `stagger` turns the ends of a pair apart, and no other end. One arc
    // runs each way between the place and the transition, and one each way
    // between the transition and the component.
    for (const id of ["input", "output", "port-input", "port-output"]) {
      expect(shapes[id]?.placed).not.toEqual(level[id]?.placed);
    }
    const oneWay = { ...scene, arcs: scene.arcs.slice(0, 1) };
    expect(arcShapes(oneWay, portEnds, none, routing).list[0]?.placed).toEqual(
      arcShapes(oneWay, portEnds, none, { ...routing, stagger: 0 }).list[0]
        ?.placed,
    );
  });

  it("gives the arcs on one side of a node a point each", () => {
    const shapes = byId(arcShapes(scene, portEnds, none, routing));
    const atTransition = [
      shapes.input?.placed.target.point,
      shapes.output?.placed.source.point,
      shapes["port-input"]?.placed.target.point,
      shapes["port-output"]?.placed.source.point,
    ];

    // No two of the four ends at the transition are at one point.
    const places = new Set(
      atTransition.map((point) => `${point?.x},${point?.y}`),
    );
    expect(places.size).toBe(4);
  });

  it("keeps the order of the scene and the ids of the nodes each arc joins", () => {
    const { list } = arcShapes(scene, portEnds, none, routing);
    expect(
      list.map((shape) => [shape.id, shape.sourceId, shape.targetId]),
    ).toEqual([
      ["input", "place", "transition"],
      ["output", "transition", "place"],
      ["port-input", "component", "transition"],
      ["port-output", "transition", "component"],
    ]);
  });

  it("leaves out an arc whose pin is not measured, and draws the others", () => {
    const { list } = arcShapes(scene, new Map(), none, routing);
    expect(list.map((shape) => shape.id)).toEqual(["input", "output"]);
  });

  it("leaves out an arc whose node is missing", () => {
    const { list } = arcShapes(
      { ...scene, nodes: nodes.filter((node) => node.id !== "place") },
      portEnds,
      none,
      routing,
    );
    expect(list.map((shape) => shape.id)).toEqual([
      "port-input",
      "port-output",
    ]);
  });

  it("writes the line up to the head, the whole line, and the head", () => {
    const shape = byId(arcShapes(scene, portEnds, none, routing)).input;

    expect(shape?.paths.shaft).toMatch(/^M[-\d.]+,[-\d.]+C[-\d., ]+$/);
    // The whole line is the same curve and a straight stretch under the head.
    expect(shape?.paths.line).toMatch(/^M[-\d.]+,[-\d.]+C[-\d., ]+L[-\d.,]+$/);
    expect(shape?.paths.line.startsWith(shape.paths.shaft)).toBe(true);
    // The round end of the line: a stroke of no length where the line ends.
    expect(shape?.paths.lineCap).toMatch(/^M[-\d.]+,[-\d.]+h0$/);
    expect(
      shape?.paths.line.endsWith(`L${shape.paths.lineCap.slice(1, -2)}`),
    ).toBe(true);
    expect(shape?.paths.head).toMatch(/^M.*Z$/);
  });
});

describe("the shapes of the scene after", () => {
  it("are the same objects, and the same list, when nothing draws differently", () => {
    const before = arcShapes(scene, portEnds, none, routing);
    // A scene is rebuilt with every node and arc a new object.
    const after = arcShapes(
      withArcs({}),
      new Map(portEnds),
      none,
      routing,
      before,
    );

    expect(after.list).toBe(before.list);
  });

  it("keep every arc but the ones whose focus or selection changed", () => {
    const before = arcShapes(scene, portEnds, none, routing);
    const after = arcShapes(
      withArcs({ input: { focus: "outgoing" }, output: { selected: true } }),
      portEnds,
      none,
      routing,
      before,
    );

    expect(after.list[0]).not.toBe(before.list[0]);
    expect(after.list[0]?.focus).toBe("outgoing");
    expect(after.list[1]).not.toBe(before.list[1]);
    expect(after.list[1]?.selected).toBe(true);
    expect(after.list[2]).toBe(before.list[2]);
    expect(after.list[3]).toBe(before.list[3]);
    // The curve is the same, so it is not computed or written again.
    expect(after.list[0]?.geometry).toBe(before.list[0]?.geometry);
    expect(after.list[0]?.paths).toBe(before.list[0]?.paths);
  });

  it.each<Partial<CanvasArc>>([
    { color: "#abcdef" },
    { weight: 3 },
    { kind: "read" },
  ])(
    "give an arc that changed to %o a new shape, on the curve it had",
    (change) => {
      const before = arcShapes(scene, portEnds, none, routing);
      const after = arcShapes(
        withArcs({ input: change }),
        portEnds,
        none,
        routing,
        before,
      );

      expect(after.list[0]).not.toBe(before.list[0]);
      expect(after.list[0]).toMatchObject(change);
      expect(after.list[0]?.geometry).toBe(before.list[0]?.geometry);
      expect(after.list[0]?.paths).toBe(before.list[0]?.paths);
      expect(after.list[1]).toBe(before.list[1]);
    },
  );

  it("recompute the arcs a moved node changes only, without changing the scene", () => {
    const snapshot = structuredClone(chain);
    const before = arcShapes(chain, portEnds, none, routing);
    const computed = vi.spyOn(geometry, "arcGeometry");

    const after = arcShapes(
      withNodeAt("node-0", { x: 0, y: 120 }, chain),
      portEnds,
      none,
      routing,
      before,
    );

    // One arc ends at the node. The next arc leaves the other side of the
    // node they share, where nothing moved, and the two after it are out of
    // reach.
    expect(computed).toHaveBeenCalledTimes(1);
    expect(after.list[0]?.geometry.curve.start).not.toEqual(
      before.list[0]?.geometry.curve.start,
    );
    expect(after.list[1]?.geometry).toBe(before.list[1]?.geometry);
    expect(after.list[2]).toBe(before.list[2]);
    expect(after.list[3]).toBe(before.list[3]);
    expect(chain).toEqual(snapshot);
    computed.mockRestore();
  });

  it("move the other arcs of a side when a node across one of them moves", () => {
    // Three places to the right of a transition, one above the other.
    const [place, transition] = nodes;
    if (!place || !transition) {
      throw new Error("the test scene starts with a place and a transition");
    }
    const fan: CanvasScene = {
      ...scene,
      nodes: [
        { ...transition, position: { x: 0, y: 0 } },
        ...[-200, 0, 200].map((y, index) => ({
          ...place,
          id: `place-${index}`,
          position: { x: 400, y },
        })),
      ],
      arcs: [0, 1, 2].map((index) => ({
        ...arcBase,
        id: `arc-${index}`,
        sourceId: "transition",
        targetId: `place-${index}`,
      })),
    };
    const startOf = (shapes: ReturnType<typeof arcShapes>, index: number) =>
      shapes.list[index]?.geometry.curve.start.y ?? 0;
    const before = arcShapes(fan, portEnds, none, routing);
    expect(startOf(before, 0)).toBeLessThan(startOf(before, 1));
    expect(startOf(before, 1)).toBeLessThan(startOf(before, 2));

    // The top place goes to the bottom: the three arcs keep the order of
    // their places, so each of them takes another point.
    const after = arcShapes(
      withNodeAt("place-0", { x: 400, y: 400 }, fan),
      portEnds,
      none,
      routing,
      before,
    );
    expect(startOf(after, 1)).toBeCloseTo(startOf(before, 0));
    expect(startOf(after, 2)).toBeCloseTo(startOf(before, 1));
    expect(startOf(after, 0)).toBeCloseTo(startOf(before, 2));
  });

  it("route every arc again for other settings", () => {
    const before = arcShapes(scene, portEnds, none, routing);
    const after = arcShapes(
      scene,
      portEnds,
      none,
      // Nothing turns an end: it leaves along the normal of its outline.
      { ...routing, lean: 0, fan: 0, stagger: 0 },
      before,
    );

    expect(after.list[0]?.paths.line).not.toBe(before.list[0]?.paths.line);
    expect(after.list[0]?.placed.target.direction).toEqual(
      after.list[0]?.placed.target.normal,
    );
  });

  it("follow a pin that moved", () => {
    const before = arcShapes(scene, portEnds, none, routing);
    const after = arcShapes(
      scene,
      new Map([
        ...portEnds,
        [
          "port-input",
          { source: fixedEndpoint(650, 60, Position.Right), target: null },
        ],
      ]),
      none,
      routing,
      before,
    );

    expect(after.list[2]?.geometry.curve.start).toEqual({ x: 650, y: 60 });
    expect(after.list[3]).toBe(before.list[3]);
    expect(after.list[0]).toBe(before.list[0]);
  });

  it("make room for an arc the other way when one appears", () => {
    const oneWay = { ...scene, arcs: scene.arcs.slice(0, 1) };
    const before = arcShapes(oneWay, portEnds, none, routing);
    const after = arcShapes(
      { ...scene, arcs: scene.arcs.slice(0, 2) },
      portEnds,
      none,
      routing,
      before,
    );

    // Alone, the arc leaves the middle of its side of the place. With an
    // arc the other way it shares that side, and leaves before the middle.
    expect(before.list[0]?.placed.source.fromMiddle).toBeCloseTo(0);
    expect(after.list[0]?.placed.source.fromMiddle).toBeLessThan(0);
    expect(after.list[0]?.paths.line).not.toBe(before.list[0]?.paths.line);
  });
});

describe("the arcs that draw their own strokes", () => {
  const aloneIn = (
    input: Parameters<typeof arcShapes>[0],
    leavingFocus: ReadonlySet<string> = none,
  ) =>
    arcShapes(input, portEnds, leavingFocus, routing)
      .list.filter((shape) => shape.alone)
      .map((shape) => shape.id);

  it("are not the arcs at rest between two nodes", () => {
    // The arcs at the component's port follow its pin.
    expect(aloneIn(scene)).toEqual(["port-input", "port-output"]);
  });

  it.each([
    ["has a focus role", { focus: "incoming" }],
    ["is selected", { selected: true }],
    ["is a read arc", { kind: "read" }],
    ["is an inhibitor arc", { kind: "inhibitor" }],
  ] as const)("include an arc that %s", (_why, change) => {
    expect(aloneIn(withArcs({ input: change }))).toContain("input");
    expect(aloneIn(withArcs({ input: change }))).not.toContain("output");
  });

  it("include an arc that had a role a moment ago", () => {
    expect(aloneIn(scene, new Set(["output"]))).toContain("output");
  });

  it("include the arcs of a node that is being dragged, until it is dropped", () => {
    const dragging = withNodeAt("place", { x: -200, y: 100 });
    expect(aloneIn(dragging)).toContain("input");
    expect(aloneIn(dragging)).toContain("output");

    const before = arcShapes(dragging, portEnds, none, routing);
    const dropped = arcShapes(
      {
        ...dragging,
        nodes: dragging.nodes.map((node) => ({ ...node, dragging: false })),
      },
      portEnds,
      none,
      routing,
      before,
    );
    // The same curve, drawn with the arcs at rest again.
    expect(dropped.list[0]?.alone).toBe(false);
    expect(dropped.list[0]?.paths).toBe(before.list[0]?.paths);
  });

  it("include the arcs of a node that shares an arc with a dragged node, and none further off", () => {
    // The ends at a node are placed together, so the other arcs of the node
    // next to the dragged one can move with every frame.
    expect(aloneIn(withNodeAt("node-0", { x: 0, y: 120 }, chain))).toEqual([
      "arc-0",
      "arc-1",
    ]);
  });
});
