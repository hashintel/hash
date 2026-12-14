import { Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { buildDrawList } from "./draw-list";

import type { SceneNode, SceneVector } from "@hashintel/petrinaut-core";
import type { Matrix4 } from "three";

const placed = (position: SceneVector = [0, 0, 0]) => ({
  position,
  rotation: [0, 0, 0] as SceneVector,
  scale: [1, 1, 1] as SceneVector,
});

const painted = { color: "#2563eb", opacity: 1 };

/** Where `matrix` puts `point`, rounded to what a float keeps. */
const moved = (matrix: Matrix4, point: SceneVector): number[] =>
  new Vector3(...point)
    .applyMatrix4(matrix)
    .toArray()
    .map((value) => Math.round(value * 1e6) / 1e6);

describe("buildDrawList", () => {
  it("gives each solid the matrix of a unit mesh: its place and its own dimensions", () => {
    const { solids } = buildDrawList([
      { kind: "box", ...placed([1, 2, 3]), ...painted, size: [2, 4, 6] },
      { kind: "sphere", ...placed(), ...painted, radius: 3 },
      { kind: "cone", ...placed(), ...painted, radius: 2, height: 5 },
    ]);

    expect(solids.map((solid) => solid.shape)).toEqual([
      "box",
      "sphere",
      "cone",
    ]);
    // A corner of the unit cube, the pole of the unit sphere, the rim of the unit cone.
    expect(moved(solids[0]!.matrix, [0.5, 0.5, 0.5])).toEqual([2, 4, 6]);
    expect(moved(solids[1]!.matrix, [0, 1, 0])).toEqual([0, 3, 0]);
    expect(moved(solids[2]!.matrix, [1, -0.5, 0])).toEqual([2, -2.5, 0]);
  });

  it("places what a group holds by the group, and a group by the one around it", () => {
    const sphere: SceneNode = {
      kind: "sphere",
      ...placed([1, 0, 0]),
      ...painted,
      radius: 1,
    };
    const { solids, models, labels } = buildDrawList([
      {
        kind: "group",
        ...placed([0, 10, 0]),
        children: [
          {
            kind: "group",
            position: [0, 0, 0],
            // A quarter turn about the vertical axis takes x to -z.
            rotation: [0, Math.PI / 2, 0],
            scale: [2, 2, 2],
            children: [
              sphere,
              { kind: "model", ...placed([1, 0, 0]), name: "Crate", size: 2 },
              {
                kind: "label",
                position: [1, 0, 0],
                text: "Here",
                color: "#111827",
                fontSize: 12,
              },
            ],
          },
        ],
      },
    ]);

    expect(moved(solids[0]!.matrix, [0, 0, 0])).toEqual([0, 10, -2]);
    expect(moved(solids[0]!.matrix, [0, 1, 0])).toEqual([0, 12, -2]);
    expect(models).toEqual([
      expect.objectContaining({ name: "Crate", size: 2 }),
    ]);
    expect(moved(models[0]!.matrix, [0, 0, 0])).toEqual([0, 10, -2]);
    expect(labels).toEqual([expect.objectContaining({ text: "Here" })]);
    expect(
      labels[0]!.position
        .toArray()
        .map((value) => Math.round(value * 1e6) / 1e6),
    ).toEqual([0, 10, -2]);
  });
});
