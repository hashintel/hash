import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { readHexColor } from "./animated-scene.test-helpers";
import { poseOf, sceneHolder } from "./pose";
import { SceneMotion } from "./scene-motion";

import type { SceneNode } from "./scene";
import type { KeyedNode, SceneState, Timing } from "./scene-motion";

setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc") as () => void;

const slowly: Timing = { duration: 1e9, delay: 0, ease: "linear", arc: 0 };

const groupAt = (x: number): SceneNode => ({
  kind: "group",
  position: [x, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  children: [],
});

const keyed = (
  key: string,
  node: SceneNode,
  exit: KeyedNode["exit"],
): KeyedNode => ({
  key,
  node,
  pose: poseOf(node, sceneHolder, readHexColor),
  move: slowly,
  enter: null,
  exit,
});

const stateOf = (...nodes: KeyedNode[]): SceneState => ({
  options: { navigation: "none", projection: "perspective" },
  fixed: [],
  keyed: nodes,
});

/** How many of `references` something still holds. */
const countHeld = async (
  references: readonly WeakRef<object>[],
): Promise<number> => {
  // A weak reference holds its target until the task that made it ends.
  await new Promise((resolve) => {
    setTimeout(resolve);
  });
  collectGarbage();
  return references.filter((reference) => reference.deref() !== undefined)
    .length;
};

describe("what the motion of an animated scene holds", () => {
  it("lets go of the state a leaving node came from", async () => {
    const motion = new SceneMotion();
    const states = Array.from({ length: 10 }, (_, index) => {
      const scene = { index };
      motion.follow(
        stateOf(
          keyed(`${index}`, groupAt(scene.index), () => ({
            pose: poseOf(groupAt(-scene.index), sceneHolder, readHexColor),
            timing: slowly,
          })),
        ),
        [],
      );
      return new WeakRef(scene);
    });

    // The last one can still leave.
    expect(await countHeld(states)).toBe(1);
    expect(motion.scene().nodes).toHaveLength(states.length);
  });

  it("lets go of the node that stood where a waiting move started", async () => {
    const motion = new SceneMotion();
    const leave: KeyedNode["exit"] = () => ({
      pose: poseOf(groupAt(-1), sceneHolder, readHexColor),
      timing: slowly,
    });
    const replaced = Array.from({ length: 10 }, (_, index) => {
      const node = groupAt(0);
      motion.follow(stateOf(keyed(`${index}`, node, leave)), []);
      motion.follow(stateOf(keyed(`${index}`, groupAt(1), leave)), []);
      motion.follow(stateOf(), []);
      return new WeakRef(node);
    });

    expect(await countHeld(replaced)).toBe(0);
    expect(motion.scene().nodes).toHaveLength(replaced.length);
  });
});
