import { describe, expect, it } from "vitest";

import {
  advanceSceneMotion,
  isSceneMoving,
  sceneInMotion,
} from "./scene-motion";

import type { FrameCause, SceneMotion } from "./scene-motion";
import type {
  SceneNode,
  SceneVector,
  VisualizerScene,
} from "@hashintel/petrinaut-core";

const sceneOf = (...nodes: SceneNode[]): VisualizerScene => ({
  options: { navigation: "none", projection: "perspective" },
  nodes,
});

const placed = (position: SceneVector) => ({
  position,
  rotation: [0, 0, 0] as SceneVector,
  scale: [1, 1, 1] as SceneVector,
});

const box = (
  key: string | undefined,
  position: SceneVector,
): Extract<SceneNode, { kind: "box" }> => ({
  ...(key === undefined ? {} : { key }),
  kind: "box",
  ...placed(position),
  color: "#2563eb",
  opacity: 1,
  size: [1, 1, 1],
});

const group = (
  key: string | undefined,
  position: SceneVector,
  ...children: SceneNode[]
): SceneNode => ({
  ...(key === undefined ? {} : { key }),
  kind: "group",
  ...placed(position),
  children,
});

/** The frames of a run in turn: the first is shown as it is. */
const play = (
  ...frames: [
    scene: VisualizerScene,
    at: number,
    cause?: FrameCause,
    speed?: number,
  ][]
): SceneMotion => {
  let motion: SceneMotion | null = null;
  for (const [scene, at, cause = "event", speed = 1] of frames) {
    motion = advanceSceneMotion(motion, scene, { at, cause, speed });
  }
  if (!motion) {
    throw new Error("A run needs a frame.");
  }
  return motion;
};

const rounded = (vector: SceneVector): number[] =>
  vector.map((value) => Math.round(value * 1e9) / 1e9);

/** Where each node at the root is drawn at `now`. */
const drawnAt = (motion: SceneMotion, now: number): number[][] =>
  sceneInMotion(motion, now).nodes.map((node) => rounded(node.position));

describe("a shape whose frame moved it", () => {
  const movedBox = play(
    [sceneOf(box("a", [0, 0, 0])), 0],
    [sceneOf(box("a", [8, 4, -2])), 1000],
  );

  it("starts where it was drawn and ends where the frame puts it, 0.6 simulated seconds later", () => {
    expect(drawnAt(movedBox, 1000)).toEqual([[0, 0, 0]]);
    // Halfway through its time it has covered seven eighths of the way.
    expect(drawnAt(movedBox, 1300)).toEqual([[7, 3.5, -1.75]]);
    expect(isSceneMoving(movedBox, 1599)).toBe(true);

    expect(drawnAt(movedBox, 1600)).toEqual([[8, 4, -2]]);
    expect(isSceneMoving(movedBox, 1600)).toBe(false);
    // At rest, the scene drawn is the frame itself.
    expect(sceneInMotion(movedBox, 1600)).toBe(movedBox.scene);
  });

  it("takes a tenth of the time on screen at ten times the speed, and none at the highest", () => {
    const fast = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(box("a", [8, 4, -2])), 1000, "event", 10],
    );
    expect(drawnAt(fast, 1030)).toEqual([[7, 3.5, -1.75]]);
    expect(isSceneMoving(fast, 1060)).toBe(false);

    const unbounded = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(box("a", [8, 4, -2])), 1000, "event", Number.POSITIVE_INFINITY],
    );
    expect(drawnAt(unbounded, 1000)).toEqual([[8, 4, -2]]);
    expect(isSceneMoving(unbounded, 1000)).toBe(false);
  });

  it("turns and grows on its way as it moves", () => {
    const turned: SceneNode = {
      ...box("a", [0, 0, 0]),
      rotation: [0, Math.PI, 0],
      scale: [2, 3, 1],
    };
    const motion = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(turned), 1000],
    );

    expect(sceneInMotion(motion, 1300).nodes[0]).toMatchObject({
      rotation: [0, Math.PI * 0.875, 0],
      scale: [1.875, 2.75, 1],
    });
  });
});

describe("a frame that arrives while a shape is under way", () => {
  const first: [VisualizerScene, number][] = [
    [sceneOf(box("a", [0, 0, 0]), box("b", [0, 0, 5])), 0],
    [sceneOf(box("a", [8, 0, 0]), box("b", [0, 0, 5])), 1000],
  ];

  it("cuts the movement where the shape is at that time, and sends it on from there", () => {
    // A quarter of the time in, the shape has covered 1 - 0.75³ of 8.
    const cut = play(...first, [
      sceneOf(box("a", [8, 0, 6]), box("b", [0, 0, 5])),
      1150,
    ]);

    // Nothing was drawn between the two frames: the place is computed.
    expect(drawnAt(cut, 1150)[0]).toEqual([4.625, 0, 0]);
    expect(drawnAt(cut, 1450)[0]).toEqual([7.578125, 0, 5.25]);
    expect(drawnAt(cut, 1750)[0]).toEqual([8, 0, 6]);
    expect(isSceneMoving(cut, 1750)).toBe(false);
  });

  it("leaves a shape alone when the frame moved another one", () => {
    const other = play(...first, [
      sceneOf(box("a", [8, 0, 0]), box("b", [0, 0, 9])),
      1150,
    ]);

    // `a` is where its first movement has it. Started again, it would be at 6.58.
    expect(drawnAt(other, 1300)).toEqual([
      [7, 0, 0],
      [0, 0, 7.3125],
    ]);
    expect(drawnAt(other, 1600)[0]).toEqual([8, 0, 0]);
    expect(isSceneMoving(other, 1600)).toBe(true);
    expect(isSceneMoving(other, 1750)).toBe(false);
  });

  it("ends every movement when the view is put somewhere", () => {
    const here = play(...first, [first[1]![0], 1150, "seek"]);
    expect(drawnAt(here, 1150)[0]).toEqual([8, 0, 0]);
    expect(isSceneMoving(here, 1150)).toBe(false);

    const elsewhere = play(...first, [
      sceneOf(box("a", [-3, 1, 2]), box("b", [0, 0, 5])),
      1150,
      "seek",
    ]);
    expect(drawnAt(elsewhere, 1150)[0]).toEqual([-3, 1, 2]);
    expect(isSceneMoving(elsewhere, 1150)).toBe(false);
  });

  it("follows a place that changes with no firing, without falling behind it", () => {
    // A shape at rest is drawn where each frame has it.
    const drifting = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(box("a", [0.2, 0, 0])), 16, "flow"],
    );
    expect(drawnAt(drifting, 16)).toEqual([[0.2, 0, 0]]);
    expect(isSceneMoving(drifting, 16)).toBe(false);

    // One under way keeps closing the distance it started with.
    const chased = play(...first, [
      sceneOf(box("a", [9, 1, 0]), box("b", [0, 0, 5])),
      1300,
      "flow",
    ]);
    expect(drawnAt(chased, 1300)[0]).toEqual([8, 1, 0]);
    expect(drawnAt(chased, 1600)[0]).toEqual([9, 1, 0]);
  });
});

describe("the identity of a shape", () => {
  it("is its key and not its turn in the list", () => {
    const swapped = play(
      [sceneOf(box("a", [0, 0, 0]), box("b", [4, 0, 0])), 0],
      [sceneOf(box("b", [4, 0, 0]), box("a", [0, 0, 0])), 1000],
    );
    expect(isSceneMoving(swapped, 1000)).toBe(false);

    const overtaken = play(
      [sceneOf(box("a", [0, 0, 0]), box("b", [4, 0, 0])), 0],
      [sceneOf(box("b", [4, 0, 0]), box("a", [0, 0, 6])), 1000],
    );
    expect(drawnAt(overtaken, 1300)).toEqual([
      [4, 0, 0],
      [0, 0, 5.25],
    ]);
  });

  it("is new for a shape that appears, which is drawn at its place at once", () => {
    const replaced = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(box("b", [5, 5, 5])), 1000],
    );
    expect(drawnAt(replaced, 1000)).toEqual([[5, 5, 5]]);
    expect(isSceneMoving(replaced, 1000)).toBe(false);
  });

  it.each<[string, VisualizerScene, VisualizerScene]>([
    [
      "has no key",
      sceneOf(box(undefined, [0, 0, 0])),
      sceneOf(box(undefined, [8, 0, 0])),
    ],
    [
      "shares its key with a sibling",
      sceneOf(box("a", [0, 0, 0]), box("a", [1, 0, 0])),
      sceneOf(box("a", [8, 0, 0]), box("a", [9, 0, 0])),
    ],
    [
      "became another kind of shape",
      sceneOf(box("a", [0, 0, 0])),
      sceneOf({ ...box("a", [8, 0, 0]), kind: "sphere", radius: 1 }),
    ],
    [
      "is in another keyed group than before",
      sceneOf(
        group("A", [-4, 0, 0], box("a", [0, 1, 0])),
        group("B", [4, 0, 0]),
      ),
      sceneOf(
        group("A", [-4, 0, 0]),
        group("B", [4, 0, 0], box("a", [0, 2, 0])),
      ),
    ],
  ])("is not kept by a shape that %s", (_reason, before, after) => {
    const motion = play([before, 0], [after, 1000]);
    expect(isSceneMoving(motion, 1000)).toBe(false);
    expect(sceneInMotion(motion, 1000)).toBe(after);
  });

  it("is kept inside a group with no key, whatever keyed shapes come and go beside it", () => {
    const motion = play(
      [sceneOf(group(undefined, [1, 0, 0], box("a", [0, 0, 0]))), 0],
      [
        sceneOf(
          box("new", [0, 9, 0]),
          group(undefined, [1, 0, 0], box("a", [0, 0, 4])),
        ),
        1000,
      ],
    );

    expect(sceneInMotion(motion, 1300).nodes).toEqual([
      box("new", [0, 9, 0]),
      group(undefined, [1, 0, 0], box("a", [0, 0, 3.5])),
    ]);
  });

  it("moves a group with all it holds, and a label by its position alone", () => {
    const label = (position: SceneVector): SceneNode => ({
      key: "name",
      kind: "label",
      position,
      text: "Box 1",
      color: "#111827",
      fontSize: 12,
    });
    const motion = play(
      [
        sceneOf(
          group("a", [0, 0, 0], box(undefined, [0, 1, 0])),
          label([0, 0, 0]),
        ),
        0,
      ],
      [
        sceneOf(
          group("a", [6, 0, 0], box(undefined, [0, 1, 0])),
          label([0, 4, 0]),
        ),
        1000,
      ],
    );

    expect(sceneInMotion(motion, 1300).nodes).toEqual([
      group("a", [5.25, 0, 0], box(undefined, [0, 1, 0])),
      label([0, 3.5, 0]),
    ]);
  });
});
