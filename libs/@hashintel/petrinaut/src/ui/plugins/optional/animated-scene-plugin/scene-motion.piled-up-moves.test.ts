/**
 * What `SceneMotion` does with a node that is told to move again before it
 * arrived: it is cut where it is drawn, and goes on from there to its new
 * place. These tests hold what that means when moves pile up, so that a
 * change of the rule shows here.
 */
import { describe, expect, it } from "vitest";

import { readHexColor } from "./animated-scene.test-helpers";
import { poseOf, sceneHolder } from "./pose";
import { SceneMotion } from "./scene-motion";

import type { Ease } from "./language";
import type { SceneNode } from "./scene";
import type { KeyedNode, SceneState, Timing } from "./scene-motion";

/** A keyed box at `x`, which takes a second to get there. */
const keyed = (key: string, x: number, ease: Ease = "linear"): KeyedNode => {
  const node: SceneNode = {
    kind: "box",
    position: [x, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    size: [1, 1, 1],
    color: "#000000",
    opacity: 1,
  };
  const move: Timing = { duration: 1, delay: 0, ease, arc: 0 };
  return {
    key,
    node,
    pose: poseOf(node, sceneHolder, readHexColor),
    move,
    enter: null,
    exit: () => null,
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

/** Where the first box is drawn. */
const first = (motion: SceneMotion): number => drawn(motion)[0] ?? Number.NaN;

describe("a node told to move again before it arrived", () => {
  it("covers moves given together as one, and arrives with a node that was told to move once", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0), keyed("b", 0)));

    // Three firings in one frame, each of which puts `a` four further along.
    // `b` moves with the last one only.
    motion.follow(stateOf(keyed("a", 4), keyed("b", 0)), []);
    motion.follow(stateOf(keyed("a", 8), keyed("b", 0)), []);
    motion.follow(stateOf(keyed("a", 12), keyed("b", 4)), []);

    // Each is half way along its own way: `a` stops at no place on it.
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([6, 2]);
    motion.advance(0.5);
    expect(drawn(motion)).toEqual([12, 4]);
    expect(motion.moving).toBe(false);
  });

  it("stays one firing behind, and reaches no place on the way, when firings come evenly and twice as often as a move lasts", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    const covered: number[] = [];
    let before = 0;
    for (let firing = 1; firing <= 12; firing++) {
      motion.follow(stateOf(keyed("a", 4 * firing)), []);
      motion.advance(0.5);
      covered.push(first(motion) - before);
      before = first(motion);
    }

    // Half of what is left to the newest place, between each two firings.
    expect(covered.slice(0, 4)).toEqual([2, 3, 3.5, 3.75]);
    expect(covered.at(-1)).toBeCloseTo(4, 2);
    expect(4 * 12 - first(motion)).toBeCloseTo(4, 2);
    // The last move has half a second left.
    motion.advance(0.499);
    expect(motion.moving).toBe(true);
    motion.advance(0.001);
    expect(motion.moving).toBe(false);
    expect(first(motion)).toBe(48);
  });

  it("waits out its delay once, when firings come faster than the delay", () => {
    const delayed = (x: number): KeyedNode => {
      const node = keyed("a", x);
      return { ...node, move: { ...node.move, delay: 0.2 } };
    };
    const motion = new SceneMotion();
    motion.settle(stateOf(delayed(0)));

    motion.follow(stateOf(delayed(4)), []);
    motion.advance(0.15);
    motion.follow(stateOf(delayed(8)), []);
    motion.advance(0.15);
    // Its delay ran from the first firing: a tenth of the way to 8.
    expect(first(motion)).toBeCloseTo(0.8);

    // Both redirects arrive in one draw. Neither should restart the delay.
    motion.follow(stateOf(delayed(10)), []);
    motion.follow(stateOf(delayed(12)), []);
    motion.advance(0.5);
    expect(first(motion)).toBeCloseTo(6.4);
  });

  it.each([
    // Half way through an ease in and out it is half way, and at its fastest.
    { ease: "inOut", cutAt: 2, halfASecondOn: 7.25 },
    // An ease in has covered an eighth by then.
    { ease: "in", cutAt: 0.5, halfASecondOn: 4.25 },
  ] as const)(
    "does not ease into the move it starts where it is cut, when its moves ease $ease",
    ({ ease, cutAt, halfASecondOn }) => {
      const motion = new SceneMotion();
      motion.settle(stateOf(keyed("a", 0, ease)));
      motion.follow(stateOf(keyed("a", 4, ease)), []);
      motion.advance(0.5);
      expect(first(motion)).toBeCloseTo(cutAt);

      motion.follow(stateOf(keyed("a", 6, ease)), []);
      motion.follow(stateOf(keyed("a", 8, ease)), []);

      // The rest of the way with no ease in: an ease out covers seven
      // eighths of it in half the time, and a linear move half of it.
      motion.advance(0.5);
      expect(first(motion)).toBeCloseTo(halfASecondOn);
      motion.advance(0.5);
      expect(drawn(motion)).toEqual([8]);
      expect(motion.moving).toBe(false);
    },
  );
});
