import { describe, expect, it } from "vitest";

import {
  type ArcRoutingSettings,
  defaultArcRoutingSettings,
  getArcLine,
  placeArcEnds,
  type PlacedArc,
  type PlacedArcEnd,
  type RoutedArc,
} from "./arc-routing";

import type { Point } from "./geometry";
import type { OutlineNode } from "./outline";

const settings = defaultArcRoutingSettings;

/** Ends that stay square to the outline, so a test reads their points alone. */
const square: ArcRoutingSettings = { ...settings, lean: 0, fan: 0 };

const transition = (x: number, y: number): OutlineNode => ({
  position: { x, y },
  width: 180,
  height: 50,
  cornerRadius: 0,
});

const pill = (x: number, y: number): OutlineNode => ({
  ...transition(x, y),
  cornerRadius: 25,
});

const arc = (
  source: RoutedArc["source"],
  target: RoutedArc["target"],
  paired = false,
): RoutedArc => ({ source, target, paired });

const expectPoint = (point: Point, x: number, y: number): void => {
  expect(point.x).toBeCloseTo(x);
  expect(point.y).toBeCloseTo(y);
};

const headingOf = ({ direction }: PlacedArcEnd): number =>
  (Math.atan2(direction.y, direction.x) * 180) / Math.PI;

describe("the ends of the arcs at a node", () => {
  it("puts a lone arc in the middle of the two sides that face each other, square on", () => {
    const [placed] = placeArcEnds(
      [arc(transition(0, 0), transition(400, 0))],
      settings,
    ).placed;

    expectPoint(placed!.source.point, 90, 0);
    expectPoint(placed!.source.direction, 1, 0);
    expectPoint(placed!.target.point, 310, 0);
    expectPoint(placed!.target.direction, -1, 0);
    expect(placed!.source.fromMiddle).toBeCloseTo(0);
  });

  it("shares a side at equal distances, in the order of the nodes its arcs go to", () => {
    const hub = transition(0, 0);
    const { placed } = placeArcEnds(
      [
        arc(hub, transition(400, 200)),
        arc(hub, transition(400, -200)),
        arc(hub, transition(400, 0)),
      ],
      square,
    );

    // The side is 50 long: three arcs and the gaps at its ends make four.
    expect(placed.map(({ source }) => source.point)).toEqual([
      { x: 90, y: 12.5 },
      { x: 90, y: -12.5 },
      { x: 90, y: 0 },
    ]);
  });

  it("keeps the arcs of a side the spacing apart where the side has room", () => {
    const tall = { ...transition(0, 0), width: 100, height: 200 };
    const { placed } = placeArcEnds(
      [
        arc(tall, transition(400, -100)),
        arc(tall, transition(400, 0)),
        arc(tall, transition(400, 100)),
      ],
      { ...square, spacing: 20 },
    );

    expect(placed.map(({ source }) => source.point.y)).toEqual([-20, 0, 20]);
  });

  it("gives the round end of a pill to one side", () => {
    const place = pill(0, 0);
    const { placed } = placeArcEnds(
      [
        arc(place, transition(400, -150)),
        arc(place, transition(400, 0)),
        arc(place, transition(400, 150)),
      ],
      square,
    );

    for (const { source } of placed) {
      // On the half circle about (65, 0), leaving along its radius.
      expect(Math.hypot(source.point.x - 65, source.point.y)).toBeCloseTo(25);
      expect(source.normal.x * 25).toBeCloseTo(source.point.x - 65);
      expect(source.normal.y * 25).toBeCloseTo(source.point.y);
    }
    expect(placed[0]!.source.point.y).toBeLessThan(0);
    expectPoint(placed[1]!.source.point, 90, 0);
    expect(placed[2]!.source.point.y).toBeGreaterThan(0);
  });

  it("leaves an end at a fixed point on it, along its normal", () => {
    const pin = { point: { x: 300, y: 40 }, normal: { x: -1, y: 0 } };
    const [placed] = placeArcEnds(
      [arc(transition(0, 0), pin)],
      settings,
    ).placed;

    expect(placed!.target).toEqual({
      point: pin.point,
      normal: pin.normal,
      direction: pin.normal,
      fromMiddle: 0,
    });
  });
});

describe("the side an arc takes", () => {
  const node = transition(0, 0);
  const upperLeft = transition(-300, -300);
  const upperRight = transition(300, -300);
  const sideOf = (end: PlacedArcEnd): string => {
    const { x, y } = end.normal;
    if (Math.abs(x) > Math.abs(y)) {
      return x > 0 ? "right" : "left";
    }
    return y > 0 ? "bottom" : "top";
  };
  const withPreference = (sidePreference: number) => {
    const { placed } = placeArcEnds(
      [arc(upperLeft, node), arc(node, upperRight), arc(upperRight, node)],
      { ...square, sidePreference },
    );
    return {
      arrivingFromLeft: sideOf(placed[0]!.target),
      leavingToRight: sideOf(placed[1]!.source),
      arrivingFromRight: sideOf(placed[2]!.target),
    };
  };

  it("is the one that faces the other node, with no preference", () => {
    expect(withPreference(0)).toEqual({
      arrivingFromLeft: "top",
      leavingToRight: "top",
      arrivingFromRight: "top",
    });
  });

  it("is the left side for an arc that arrives and the right side for one that leaves, at full preference", () => {
    const sides = withPreference(1);
    expect(sides.arrivingFromLeft).toBe("left");
    expect(sides.leavingToRight).toBe("right");
  });

  it("is never the side that faces away from the other node", () => {
    expect(withPreference(1).arrivingFromRight).toBe("top");
  });

  it("is one side for both arcs of a two-way pair, each arc on its own left", () => {
    const place = pill(0, 0);
    const box = transition(400, 0);
    const [there, back] = placeArcEnds(
      [arc(place, box, true), arc(box, place, true)],
      { ...square, sidePreference: 1 },
    ).placed;

    for (const end of [there!.source, back!.target]) {
      expect(sideOf(end)).toBe("right");
    }
    for (const end of [there!.target, back!.source]) {
      expect(sideOf(end)).toBe("left");
    }
    // Up is to the left of the arc that runs to the right, at both nodes.
    expect(there!.source.point.y).toBeLessThan(back!.target.point.y);
    expect(there!.target.point.y).toBeLessThan(back!.source.point.y);
  });
});

describe("the direction an end leaves in", () => {
  const hub = transition(0, 0);

  it("leans towards the other end of its arc, by no more than the most turn", () => {
    const lowerRight = transition(400, 300);
    const leaning = (lean: number, maxTurn: number): number => {
      const [placed] = placeArcEnds([arc(hub, lowerRight)], {
        ...settings,
        sidePreference: 1,
        fan: 0,
        lean,
        maxTurn,
      }).placed;
      return headingOf(placed!.source);
    };

    // From the middle of the right side of the hub, at (90, 0), to the
    // middle of the left side of the other node, at (310, 300).
    const wayThere = (Math.atan2(300, 220) * 180) / Math.PI;
    expect(leaning(0, 60)).toBeCloseTo(0);
    expect(leaning(1, 60)).toBeCloseTo(wayThere);
    expect(leaning(0.5, 60)).toBeCloseTo(wayThere / 2);
    expect(leaning(1, 25)).toBeCloseTo(25);
  });

  it("fans out from the middle of its side", () => {
    const { placed } = placeArcEnds(
      [
        arc(hub, transition(400, -100)),
        arc(hub, transition(400, 0)),
        arc(hub, transition(400, 100)),
      ],
      { ...settings, lean: 0, fan: 1 },
    );

    // The outer ends are half way out from the middle: half the widest fan.
    expect(placed.map(({ source }) => headingOf(source))).toEqual([
      expect.closeTo(-22.5),
      expect.closeTo(0),
      expect.closeTo(22.5),
    ]);
  });

  it("is never towards the neighbour on its side", () => {
    const tall = { ...transition(0, 0), width: 100, height: 200 };
    // Seen from the centre the first point is the higher one. Seen from the
    // two ends on the side, the upper end looks down at it and the lower
    // looks up.
    const first = { point: { x: 150, y: 0 }, normal: { x: -1, y: 0 } };
    const second = { point: { x: 150, y: 1 }, normal: { x: -1, y: 0 } };
    const [upper, lower] = placeArcEnds([arc(tall, first), arc(tall, second)], {
      ...settings,
      lean: 1,
      fan: 0,
    }).placed;

    expect(upper!.source.point.y).toBeLessThan(lower!.source.point.y);
    expect(headingOf(upper!.source)).toBeCloseTo(headingOf(lower!.source));
  });
});

describe("the two arcs of a two-way pair", () => {
  const box = transition(0, 0);
  const other = transition(400, 0);
  const pairWith = (routing: ArcRoutingSettings) => {
    const [there, back] = placeArcEnds(
      [arc(box, other, true), arc(other, box, true)],
      routing,
    ).placed;
    return { there: there!, back: back! };
  };

  it("turn apart at both nodes, each arc to its own left", () => {
    const { there, back } = pairWith({ ...square, stagger: 2 });

    // Up is to the left of the arc that runs to the right: it leaves
    // turned up and arrives from above. The other arc mirrors it.
    expect(headingOf(there.source)).toBeCloseTo(-10);
    expect(headingOf(there.target)).toBeCloseTo(-170);
    expect(headingOf(back.source)).toBeCloseTo(170);
    expect(headingOf(back.target)).toBeCloseTo(10);
  });

  it("turn by no more than the most turn", () => {
    const { there, back } = pairWith({ ...square, stagger: 2, maxTurn: 5 });

    expect(headingOf(there.source)).toBeCloseTo(-5);
    expect(headingOf(back.target)).toBeCloseTo(5);
  });

  it("leave square on without stagger", () => {
    const { there, back } = pairWith({ ...square, stagger: 0 });

    expectPoint(there.source.direction, 1, 0);
    expectPoint(there.target.direction, -1, 0);
    expectPoint(back.source.direction, -1, 0);
    expectPoint(back.target.direction, 1, 0);
  });

  it.each([400, 250])(
    "bow apart on lines that keep the directions of their ends, with nodes %s apart",
    (distance) => {
      const routing = { ...square, stagger: 1.5 };
      const [there, back] = placeArcEnds(
        [
          arc(box, transition(distance, 0), true),
          arc(transition(distance, 0), box, true),
        ],
        routing,
      ).placed;
      const lineOf = (placedArc: PlacedArc) => {
        const { curve, arrival } = getArcLine(placedArc, routing);
        const { start, firstControl, lastControl, end } = curve;
        return {
          leaves: Math.atan2(
            firstControl.y - start.y,
            firstControl.x - start.x,
          ),
          arrives: Math.atan2(end.y - lastControl.y, end.x - lastControl.x),
          lastStretch: Math.atan2(arrival.y, arrival.x),
          // How far the middle of the curve is from the line between its
          // two ends, which here runs level.
          bow:
            (3 * (firstControl.y + lastControl.y) + start.y + end.y) / 8 -
            (start.y + end.y) / 2,
        };
      };
      const thereLine = lineOf(there!);
      const backLine = lineOf(back!);

      for (const [placedArc, line] of [
        [there!, thereLine],
        [back!, backLine],
      ] as const) {
        const { direction } = placedArc.source;
        expect(line.leaves).toBeCloseTo(Math.atan2(direction.y, direction.x));
        expect(line.arrives).toBeCloseTo(line.lastStretch);
      }
      expect(thereLine.bow).toBeLessThan(-0.5);
      expect(backLine.bow).toBeGreaterThan(0.5);
    },
  );
});

/** A net of `count` nodes on a loose grid, each joined to a few others. */
const randomNet = (count: number, seed: number) => {
  let state = seed;
  const random = (): number => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const nodes = Array.from({ length: count }, (_, index) =>
    (index % 2 === 0 ? pill : transition)(
      (index % 5) * 260 + random() * 80,
      Math.floor(index / 5) * 140 + random() * 60,
    ),
  );
  const links: [source: number, target: number][] = [];
  for (let index = 0; index < count; index++) {
    for (let link = 0; link < 3; link++) {
      const other = Math.floor(random() * count);
      if (other !== index) {
        links.push([index, other]);
      }
    }
  }
  const arcsOf = (outlines: readonly OutlineNode[]): RoutedArc[] =>
    links.map(([source, target]) =>
      arc(
        outlines[source]!,
        outlines[target]!,
        links.some(([from, to]) => from === target && to === source),
      ),
    );
  return { nodes, arcsOf };
};

describe("a routing after another", () => {
  const first = transition(0, 0);
  const second = pill(300, 0);
  const third = transition(600, 0);
  const fourth = pill(900, 0);
  const fifth = transition(1200, 0);
  const chain = [
    arc(first, second),
    arc(second, third),
    arc(third, fourth),
    arc(fourth, fifth),
  ];

  it("is the routing before when no end changed", () => {
    const before = placeArcEnds(chain, settings);
    const sameArcs = chain.map((routed) => ({ ...routed }));

    expect(placeArcEnds(sameArcs, settings, before)).toBe(before);
  });

  it("keeps the arcs a move does not reach", () => {
    const before = placeArcEnds(chain, settings);
    const moved = transition(0, 80);
    const after = placeArcEnds(
      [arc(moved, second), ...chain.slice(1)],
      settings,
      before,
    );

    expect(after.placed[0]).not.toBe(before.placed[0]);
    expect(after.placed.slice(1)).toEqual(before.placed.slice(1));
    for (const index of [1, 2, 3]) {
      expect(after.placed[index]).toBe(before.placed[index]);
    }
  });

  it("places every end again for other settings", () => {
    const before = placeArcEnds(chain, settings);
    const after = placeArcEnds(chain, { ...settings, lean: 1 }, before);

    expect(after).not.toBe(before);
    expect(after.settings.lean).toBe(1);
  });

  it.each([1, 2, 3])(
    "matches a routing from nothing after each move, on net %s",
    (seed) => {
      const { nodes, arcsOf } = randomNet(30, seed);
      let outlines = nodes;
      let routing = placeArcEnds(arcsOf(outlines), settings);

      for (let moved = 0; moved < outlines.length; moved += 3) {
        outlines = outlines.map((outline, index) =>
          index === moved
            ? {
                ...outline,
                position: {
                  x: outline.position.x + 137,
                  y: outline.position.y - 61,
                },
              }
            : outline,
        );
        routing = placeArcEnds(arcsOf(outlines), settings, routing);
        expect(routing.placed).toEqual(
          placeArcEnds(arcsOf(outlines), settings).placed,
        );
      }
    },
  );
});

describe("the ends of a whole net", () => {
  it.each([1, 2, 3])(
    "never has two neighbours of a side turned towards each other, on net %s",
    (seed) => {
      const { nodes, arcsOf } = randomNet(30, seed);
      const arcs = arcsOf(nodes);
      const { placed } = placeArcEnds(arcs, settings);

      for (const node of nodes) {
        const ends = arcs.flatMap((routed, index) => [
          ...(routed.source === node ? [placed[index]!.source] : []),
          ...(routed.target === node ? [placed[index]!.target] : []),
        ]);
        for (const one of ends) {
          for (const other of ends) {
            const apart = {
              x: other.point.x - one.point.x,
              y: other.point.y - one.point.y,
            };
            const sameSide =
              one !== other &&
              one.normal.x * other.normal.x + one.normal.y * other.normal.y >
                0.999;
            if (sameSide) {
              // Followed out from the node, the two lines do not meet.
              const closing =
                (other.direction.x - one.direction.x) * apart.x +
                (other.direction.y - one.direction.y) * apart.y;
              expect(closing).toBeGreaterThan(-1e-9);
            }
          }
        }
      }
    },
  );
});
