import { describe, expect, test } from "vitest";

import { thumbnailOf } from "./thumbnail-geometry";

import type { Place, SDCPN, Transition } from "@hashintel/petrinaut-core";

const frame = { width: 60, height: 40, inset: 5 };

const placeAt = (id: string, x: number, y: number): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y,
});

const transitionAt = (
  id: string,
  x: number,
  y: number,
  arcs: Pick<Transition, "inputArcs" | "outputArcs">,
): Transition => ({
  id,
  name: id,
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x,
  y,
  ...arcs,
});

const netOf = (places: Place[], transitions: Transition[]): SDCPN => ({
  places,
  transitions,
  types: [],
  parameters: [],
  differentialEquations: [],
});

describe("thumbnailOf", () => {
  test("a net without nodes gives nothing to draw", () => {
    const thumbnail = thumbnailOf(netOf([], []), frame);
    expect(thumbnail.places).toEqual([]);
    expect(thumbnail.arcs).toEqual([]);
  });

  test("a single node sits in the middle of the frame", () => {
    const thumbnail = thumbnailOf(netOf([placeAt("p", 400, -120)], []), frame);
    expect(thumbnail.places).toEqual([{ x: 30, y: 20 }]);
  });

  test("the net fills the frame up to its margin and keeps its proportions", () => {
    const thumbnail = thumbnailOf(
      netOf(
        [placeAt("left", 0, 0), placeAt("right", 1000, 100)],
        [transitionAt("middle", 500, 50, { inputArcs: [], outputArcs: [] })],
      ),
      frame,
    );
    // 1000 across fits the 50 of room; 100 down takes 5 of it, centred in 30.
    expect(thumbnail.places).toEqual([
      { x: 5, y: 17.5 },
      { x: 55, y: 22.5 },
    ]);
    expect(thumbnail.transitions).toEqual([{ x: 30, y: 20 }]);
  });

  test("nodes on one line are spread along it", () => {
    const thumbnail = thumbnailOf(
      netOf([placeAt("a", 10, 7), placeAt("b", 30, 7)], []),
      frame,
    );
    expect(thumbnail.places).toEqual([
      { x: 5, y: 20 },
      { x: 55, y: 20 },
    ]);
  });

  test("an arc runs from its transition to its place, in either form", () => {
    const thumbnail = thumbnailOf(
      netOf(
        [placeAt("in", 0, 0), placeAt("out", 100, 0)],
        [
          transitionAt("t", 50, 0, {
            inputArcs: [{ placeId: "in", weight: 1, type: "standard" }],
            outputArcs: [
              { endpoint: { kind: "place", placeId: "out" }, weight: 1 },
            ],
          }),
        ],
      ),
      frame,
    );
    expect(thumbnail.arcs).toEqual([
      { from: { x: 30, y: 20 }, to: { x: 5, y: 20 } },
      { from: { x: 30, y: 20 }, to: { x: 55, y: 20 } },
    ]);
  });

  test("an arc to a missing place, or to none, is left out", () => {
    const thumbnail = thumbnailOf(
      netOf(
        [placeAt("in", 0, 0)],
        [
          transitionAt("t", 50, 0, {
            inputArcs: [{ placeId: "gone", weight: 1, type: "standard" }],
            outputArcs: [{ weight: 1 }],
          }),
        ],
      ),
      frame,
    );
    expect(thumbnail.arcs).toEqual([]);
  });

  test("a node without a position is not drawn", () => {
    const thumbnail = thumbnailOf(
      netOf([placeAt("a", 0, 0), placeAt("b", Number.NaN, 0)], []),
      frame,
    );
    expect(thumbnail.places).toHaveLength(1);
  });

  test("nodes are drawn smaller as the net grows", () => {
    const small = thumbnailOf(netOf([placeAt("a", 0, 0)], []), frame);
    const large = thumbnailOf(
      netOf(
        Array.from({ length: 60 }, (_, index) =>
          placeAt(`p${index}`, index * 10, (index % 7) * 10),
        ),
        [],
      ),
      frame,
    );
    expect(large.nodeSize).toBeLessThan(small.nodeSize);
  });
});
