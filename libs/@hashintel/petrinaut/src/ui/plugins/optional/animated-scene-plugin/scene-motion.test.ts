import { describe, expect, it } from "vitest";

import { readHexColor } from "./animated-scene.test-helpers";
import { poseOf, sceneHolder } from "./pose";
import { SceneMotion } from "./scene-motion";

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

  it("is cut where it is when it is told to move again, and goes on from there to its new place", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    motion.follow(stateOf(keyed("a", 4)), []);
    motion.advance(0.5);
    motion.follow(stateOf(keyed("a", 10)), []);

    // Half way to 4, it sets out for 10, and takes the time of a move.
    expect(drawn(motion)).toEqual([2]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([6]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([10]);
    expect(motion.moving).toBe(false);
  });

  it("goes on as it was when the state that follows leaves it where it was going", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0), keyed("b", 0)));

    motion.follow(stateOf(keyed("a", 4), keyed("b", 0)), []);
    motion.advance(0.5);
    motion.follow(stateOf(keyed("a", 4), keyed("b", 4)), []);

    motion.advance(0.5);
    expect(drawn(motion)).toEqual([4, 2]);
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

  it("leaves from where it is when it goes in the middle of a move", () => {
    const motion = new SceneMotion();
    const leaving = { exit: () => passageTo([10, 0, 0]) };
    motion.settle(stateOf(keyed("a", 0, leaving)));

    motion.follow(stateOf(keyed("a", 4, leaving)), []);
    motion.advance(0.5);
    motion.follow(stateOf(), []);

    // Half way to 4, it sets out for the way out.
    expect(drawn(motion)).toEqual([2]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([6]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([]);
  });

  it("comes back from where it is when it is held again on its way out", () => {
    const motion = new SceneMotion();
    const leaving = { exit: () => passageTo([10, 0, 0]) };
    motion.settle(stateOf(keyed("a", 0, leaving)));

    motion.follow(stateOf(), []);
    motion.advance(0.5);
    motion.follow(stateOf(keyed("a", 1, leaving)), []);

    expect(drawn(motion)).toEqual([5]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([3]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([1]);
    expect(motion.moving).toBe(false);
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

  it("counts nested descendants across groups on their way out", () => {
    const motion = new SceneMotion();
    const box = boxAt([0, 0, 0]);
    const row: SceneNode = {
      kind: "group",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      children: Array<SceneNode>(98).fill(box),
    };
    // Each group has 1 + 101 × 99 nodes, with shared leaves to keep the test small.
    const node: SceneNode = {
      ...row,
      children: Array<SceneNode>(101).fill(row),
    };
    const group = {
      ...keyed("first", 0, { exit: () => passageTo([-1, 0, 0]) }),
      node,
      pose: poseOf(node, sceneHolder, readHexColor),
    };
    for (let index = 0; index <= 10; index++) {
      motion.follow(stateOf({ ...group, key: String(index) }), []);
    }
    expect(motion.moving).toBe(true);
    expect(drawn(motion)).toHaveLength(11);
    motion.follow(stateOf(keyed("last", 7)), []);
    expect(motion.moving).toBe(false);
    expect(drawn(motion)).toEqual([7]);
  });

  it("settles on the current state when distinct keys pile up on their way out", () => {
    const motion = new SceneMotion();
    const passage = passageTo([-1, 0, 0], { ...second, duration: 1e9 });
    const box = keyed("first", 0, { exit: () => passage });
    const batch = (start: number) =>
      stateOf(
        ...Array.from({ length: 10_000 }, (_, index) => ({
          ...box,
          key: String(start + index),
        })),
      );

    for (let start = 0; start <= 100_000; start += 10_000) {
      motion.follow(batch(start), []);
    }
    expect(motion.moving).toBe(true);
    motion.follow(stateOf(keyed("last", 7)), []);
    expect(motion.moving).toBe(false);
    expect(drawn(motion)).toEqual([7]);
  });

  it("changes visible keys immediately on drift but lets a firing's exit finish", () => {
    const motion = new SceneMotion();
    const leaving = { exit: () => passageTo([10, 0, 0]) };
    const hidden = keyed("hidden", 2, leaving);
    const visible = keyed("visible", 8, { enter: passageTo([0, 0, 0]) });
    motion.settle(stateOf(keyed("departing", 0, leaving), hidden));
    motion.follow(stateOf(hidden), ["Ship"]);
    motion.advance(0.5);
    motion.drift(stateOf(visible));
    expect(drawn(motion)).toEqual([5, 8]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([8]);
    expect(motion.moving).toBe(false);
  });

  it("shows a key immediately if it returns during an exit without a firing", () => {
    const motion = new SceneMotion();
    motion.settle(
      stateOf(keyed("a", 0, { exit: () => passageTo([10, 0, 0]) })),
    );
    motion.follow(stateOf(), ["Ship"]);
    motion.advance(0.5);
    motion.drift(stateOf(keyed("a", 3)));
    expect(drawn(motion)).toEqual([3]);
    expect(motion.moving).toBe(false);
  });

  it("draws a node at rest where time alone put it, with nothing on its way", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    motion.drift(stateOf(keyed("a", 0.3)));

    expect(drawn(motion)).toEqual([0.3]);
    expect(motion.moving).toBe(false);
  });

  it("carries a node on its way along by as much as time moved its place, and lets it arrive when it would have", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));
    motion.follow(stateOf(keyed("a", 4)), []);
    motion.advance(0.5);

    motion.drift(stateOf(keyed("a", 5)));

    expect(drawn(motion)).toEqual([3]);
    motion.advance(0.25);
    expect(drawn(motion)).toEqual([4]);
    motion.advance(0.25);
    expect(drawn(motion)).toEqual([5]);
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
