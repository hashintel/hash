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

/** Where each node at the root is drawn at `now`. */
const drawnAt = (motion: SceneMotion, now: number): number[][] =>
  sceneInMotion(motion, now).nodes.map((node) =>
    node.position.map((value) => Math.round(value * 1e9) / 1e9),
  );

describe("a shape whose frame moved it", () => {
  const before = sceneOf(box("a", [0, 0, 0]));
  const turned: SceneNode = {
    ...box("a", [8, 4, -2]),
    rotation: [0, Math.PI, 0],
    scale: [2, 3, 1],
  };

  it("starts where it was drawn and ends where the frame puts it, 0.6 simulated seconds later", () => {
    const moved = play([before, 0], [sceneOf(turned), 1000]);
    expect(drawnAt(moved, 1000)).toEqual([[0, 0, 0]]);
    // Halfway through its time it has covered seven eighths of the way.
    expect(sceneInMotion(moved, 1300).nodes[0]).toMatchObject({
      position: [7, 3.5, -1.75],
      rotation: [0, Math.PI * 0.875, 0],
      scale: [1.875, 2.75, 1],
    });
    expect(isSceneMoving(moved, 1599)).toBe(true);

    expect(isSceneMoving(moved, 1600)).toBe(false);
    // At rest, the scene drawn is the frame itself.
    expect(sceneInMotion(moved, 1600)).toBe(moved.scene);
  });

  it("takes a tenth of the time on screen at ten times the speed, and none at the highest", () => {
    const fast = play([before, 0], [sceneOf(turned), 1000, "event", 10]);
    expect(drawnAt(fast, 1030)).toEqual([[7, 3.5, -1.75]]);
    expect(isSceneMoving(fast, 1060)).toBe(false);

    const unbounded = play(
      [before, 0],
      [sceneOf(turned), 1000, "event", Number.POSITIVE_INFINITY],
    );
    expect(isSceneMoving(unbounded, 1000)).toBe(false);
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
  });

  it("ends every movement when the view is put somewhere", () => {
    const elsewhere = play(...first, [
      sceneOf(box("a", [-3, 1, 2]), box("b", [0, 0, 5])),
      1150,
      "seek",
    ]);
    expect(isSceneMoving(elsewhere, 1150)).toBe(false);
    expect(sceneInMotion(elsewhere, 1150)).toBe(elsewhere.scene);
  });

  it("follows a place that changes with no firing, without falling behind it", () => {
    // A shape at rest is drawn where each frame has it.
    const drifting = play(
      [sceneOf(box("a", [0, 0, 0])), 0],
      [sceneOf(box("a", [0.2, 0, 0])), 16, "flow"],
    );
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
    const overtaken = play(
      [sceneOf(box("a", [0, 0, 0]), box("b", [4, 0, 0])), 0],
      [sceneOf(box("b", [4, 0, 0]), box("a", [0, 0, 6])), 1000],
    );
    expect(drawnAt(overtaken, 1300)).toEqual([
      [4, 0, 0],
      [0, 0, 5.25],
    ]);
  });

  it.each<[string, VisualizerScene, VisualizerScene]>([
    [
      "no shape had its key before",
      sceneOf(box("a", [0, 0, 0])),
      sceneOf(box("b", [5, 5, 5])),
    ],
    [
      "it has no key",
      sceneOf(box(undefined, [0, 0, 0])),
      sceneOf(box(undefined, [8, 0, 0])),
    ],
    [
      "it shares its key with a sibling",
      sceneOf(box("a", [0, 0, 0]), box("a", [1, 0, 0])),
      sceneOf(box("a", [8, 0, 0]), box("a", [9, 0, 0])),
    ],
    [
      "it is in another keyed group than before",
      sceneOf(
        group("A", [-4, 0, 0], box("a", [0, 1, 0])),
        group("B", [4, 0, 0]),
      ),
      sceneOf(
        group("A", [-4, 0, 0]),
        group("B", [4, 0, 0], box("a", [0, 2, 0])),
      ),
    ],
  ])("is new, and drawn at its place at once, when %s", (_, before, after) => {
    const motion = play([before, 0], [after, 1000]);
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
    const child = box(undefined, [0, 1, 0]);
    const motion = play(
      [sceneOf(group("a", [0, 0, 0], child), label([0, 0, 0])), 0],
      [sceneOf(group("a", [6, 0, 0], child), label([0, 4, 0])), 1000],
    );

    expect(sceneInMotion(motion, 1300).nodes).toEqual([
      group("a", [5.25, 0, 0], child),
      label([0, 3.5, 0]),
    ]);
  });
});
