import { describe, expect, it } from "vitest";

import { readHexColor } from "./animated-scene.test-helpers";
import { poseOf, sceneHolder } from "./pose";
import { maxQueuedNodes, SceneMotion } from "./scene-motion";

import type { SceneNode, SceneVector } from "./scene";
import type { KeyedNode, Passage, SceneState, Timing } from "./scene-motion";

const second: Timing = { duration: 1, delay: 0, ease: "linear", arc: 0 };

const boxAt = (position: SceneVector): SceneNode => ({
  kind: "box",
  position,
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  size: [1, 1, 1],
  color: "#000000",
  opacity: 1,
});

const passageTo = (position: SceneVector, timing = second): Passage => ({
  pose: poseOf(boxAt(position), sceneHolder, readHexColor),
  timing,
});

/** A keyed box at `x`, which takes a second to get there. */
const keyed = (
  key: string,
  x: number,
  rest: Partial<Pick<KeyedNode, "move" | "enter" | "exit">> = {},
): KeyedNode => {
  const node = boxAt([x, 0, 0]);
  return {
    key,
    node,
    pose: poseOf(node, sceneHolder, readHexColor),
    move: second,
    enter: null,
    exit: () => null,
    ...rest,
  };
};

const stateOf = (...nodes: KeyedNode[]): SceneState => ({
  options: { navigation: "none", projection: "perspective" },
  fixed: [],
  keyed: nodes,
});

/** Where each box is drawn, along x. */
const drawn = (motion: SceneMotion): number[] =>
  motion.scene().nodes.map((node) => node.position[0]);

describe("the motion of an animated scene", () => {
  it("shows a state as it is, with nothing on its way", () => {
    const motion = new SceneMotion();

    motion.settle(stateOf(keyed("a", 0), keyed("b", 4)));

    expect(drawn(motion)).toEqual([0, 4]);
    expect(motion.moving).toBe(false);
  });

  it("takes a keyed node from where it was to where it is, over the time of its move", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    motion.follow(stateOf(keyed("a", 4)), []);

    expect(drawn(motion)).toEqual([0]);
    expect(motion.moving).toBe(true);
    motion.advance(0.25);
    expect(drawn(motion)).toEqual([1]);
    motion.advance(0.75);
    expect(drawn(motion)).toEqual([4]);
    expect(motion.moving).toBe(false);
  });

  it("waits for the delay, then runs as its ease says", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    motion.follow(
      stateOf(keyed("a", 8, { move: { ...second, delay: 1, ease: "in" } })),
      [],
    );

    motion.advance(1);
    expect(drawn(motion)).toEqual([0]);
    // An ease in is slow at first: an eighth of the way at half the time.
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([1]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([8]);
  });

  it("covers every leg in turn when it is told to move again, and hurries while legs wait", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    motion.follow(stateOf(keyed("a", 4)), []);
    motion.advance(0.5);
    motion.follow(stateOf(keyed("a", 4.5)), []);

    // Still on its first leg, and twice as fast while a second one waits.
    motion.advance(0.125);
    expect(drawn(motion)).toEqual([3]);
    motion.advance(0.125);
    expect(drawn(motion)).toEqual([4]);
    // The last leg is covered at its own pace.
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([4.25]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([4.5]);
    expect(motion.moving).toBe(false);
  });

  it("brings a new node in from where `enter` says, and one without it at once", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf());

    motion.follow(
      stateOf(keyed("a", 4, { enter: passageTo([0, 0, 0]) }), keyed("b", 9)),
      [],
    );

    expect(drawn(motion)).toEqual([0, 9]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([2, 9]);
  });

  it("sends a node that is gone where `exit` says, given what fired, then draws it no more", () => {
    const motion = new SceneMotion();
    const fired: string[][] = [];
    motion.settle(
      stateOf(
        keyed("a", 0, {
          exit: (transitions) => {
            fired.push([...transitions]);
            return passageTo([10, 0, 0]);
          },
        }),
        keyed("b", 1),
      ),
    );

    motion.follow(stateOf(), ["Ship"]);

    // The one with no way out is gone at once.
    expect(drawn(motion)).toEqual([0]);
    expect(fired).toEqual([["Ship"]]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([5]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([]);
    expect(motion.moving).toBe(false);
  });

  it("finishes the legs a node had before it goes", () => {
    const motion = new SceneMotion();
    const leaving = { exit: () => passageTo([10, 0, 0]) };
    motion.settle(stateOf(keyed("a", 0, leaving)));

    motion.follow(stateOf(keyed("a", 4, leaving)), []);
    motion.follow(stateOf(), []);

    // Two legs: to where it was going, then out.
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([4]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([7]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([]);
  });

  it("keeps a node that comes back before it set out", () => {
    const motion = new SceneMotion();
    const leaving = { exit: () => passageTo([10, 0, 0]) };
    motion.settle(stateOf(keyed("a", 0, leaving)));

    motion.follow(stateOf(), []);
    motion.follow(stateOf(keyed("a", 2, leaving)), []);

    motion.advance(0.5);
    expect(drawn(motion)).toEqual([1]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([2]);
    expect(motion.moving).toBe(false);
  });

  it("draws what is no number as the latest state has it, without a leg", () => {
    const motion = new SceneMotion();
    const label = (text: string): KeyedNode => {
      const node: SceneNode = {
        kind: "label",
        position: [0, 0, 0],
        text,
        color: "#000000",
        fontSize: 12,
      };
      return {
        ...keyed("count", 0),
        node,
        pose: poseOf(node, sceneHolder, readHexColor),
      };
    };
    motion.settle(stateOf(label("1 waiting")));

    motion.follow(stateOf(label("2 waiting")), []);

    expect(motion.moving).toBe(false);
    expect(motion.scene().nodes).toEqual([
      expect.objectContaining({ kind: "label", text: "2 waiting" }),
    ]);
  });

  it("bounds nested group snapshots across tracks and resumes after settling", () => {
    const motion = new SceneMotion();
    const box = boxAt([0, 0, 0]);
    const row: SceneNode = {
      kind: "group",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      children: Array<SceneNode>(98).fill(box),
    };
    // Reuse the leaves so each snapshot costs 1 + 101 × 99 nodes without
    // allocating a large scene in the test.
    const group = (key: string, x: number): KeyedNode => {
      const node: SceneNode = {
        ...row,
        position: [x, 0, 0],
        children: Array<SceneNode>(101).fill(row),
      };
      return {
        ...keyed(key, x),
        node,
        pose: poseOf(node, sceneHolder, readHexColor),
      };
    };
    const frame = (x: number) => stateOf(group("a", x), group("b", x + 1));
    motion.settle(frame(0));
    for (let x = 1; x <= 5; x++) {
      motion.follow(frame(x), []);
    }
    expect(motion.moving).toBe(true);
    expect(drawn(motion)).toEqual([0, 1]);
    // Completing one leg per track frees space for exactly one more frame.
    motion.advance(0.2);
    motion.follow(frame(6), []);
    expect(drawn(motion)).toEqual([1, 2]);
    motion.follow(frame(7), []);
    expect(motion.moving).toBe(false);
    expect(drawn(motion)).toEqual([7, 8]);
    motion.follow(frame(8), []);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([7.5, 8.5]);
  });

  it("shows a state at once when it leaves too many legs waiting", () => {
    const slow: Timing = { ...second, duration: 1e9 };
    const perState = 1_000;
    const motion = new SceneMotion();
    /** A thousand new nodes, each of which takes years to leave. */
    const batch = (state: number) =>
      stateOf(
        ...Array.from({ length: perState }, (_, index) =>
          keyed(`${state}-${index}`, state, {
            exit: () => passageTo([-1, 0, 0], slow),
          }),
        ),
      );

    const states = maxQueuedNodes / perState;
    for (let state = 0; state <= states; state++) {
      motion.follow(batch(state), []);
    }
    expect(drawn(motion)).toHaveLength(maxQueuedNodes + perState);

    motion.follow(batch(states + 1), []);
    expect(drawn(motion)).toEqual(
      Array.from({ length: perState }, () => states + 1),
    );
    expect(motion.moving).toBe(false);
  });

  it("ends what was under way when a state is shown at once", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));
    motion.follow(stateOf(keyed("a", 4)), []);

    motion.settle(stateOf(keyed("a", 9)));

    expect(drawn(motion)).toEqual([9]);
    expect(motion.moving).toBe(false);
  });

  it("takes in a state no firing led to: a node at rest is there, and one on its way goes there", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0), keyed("b", 0), keyed("c", 0)));
    motion.follow(stateOf(keyed("a", 4), keyed("b", 0), keyed("c", 0)), []);
    motion.advance(0.5);

    motion.adjust(stateOf(keyed("a", 8), keyed("b", 1), keyed("d", 6)));

    expect(drawn(motion)).toEqual([4, 1, 6]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([8, 1, 6]);
    expect(motion.moving).toBe(false);
  });

  it("keeps a node on its way out that such a state has again", () => {
    const out = { exit: () => passageTo([10, 0, 0]) };
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0, out)));
    motion.follow(stateOf(), []);
    motion.advance(0.5);

    motion.adjust(stateOf(keyed("a", 2, out)));
    motion.advance(1);

    expect(drawn(motion)).toEqual([2]);
  });

  it("draws the nodes with no key first, as the latest state has them", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));
    const wall = boxAt([-5, 0, 0]);

    motion.follow({ ...stateOf(keyed("a", 4)), fixed: [wall] }, []);

    expect(drawn(motion)).toEqual([-5, 0]);
    // And says which they are, for a view that is fitted to what stays.
    expect(motion.fixed).toEqual([wall]);
  });
});
