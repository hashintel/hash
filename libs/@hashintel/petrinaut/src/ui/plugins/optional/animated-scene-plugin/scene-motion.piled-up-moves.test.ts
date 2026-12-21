/**
 * What `SceneMotion` does today with a node that is told to move again before
 * it arrived. How a picture animates discrete events is not decided, so each
 * test here holds today's numbers: one that fails says the behaviour changed,
 * and is to be rewritten with what was decided.
 */
import { describe, expect, it } from "vitest";

import { readHexColor } from "./animated-scene.test-helpers";
import { poseOf, sceneHolder } from "./pose";
import { SceneMotion } from "./scene-motion";

import type { Ease } from "./language";
import type { KeyedNode, SceneState, Timing } from "./scene-motion";
import type { SceneNode } from "@hashintel/petrinaut-core";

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

/** How many seconds pass until nothing moves, in steps of a millisecond. */
const secondsToRest = (motion: SceneMotion): number => {
  let milliseconds = 0;
  while (motion.moving) {
    motion.advance(0.001);
    milliseconds += 1;
  }
  return milliseconds / 1000;
};

describe("a node told to move again before it arrived, today", () => {
  it("covers three moves given together in 1/3, 1/2 and 1 of a move's time: the first three times as fast as the last", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    // Three firings in one frame, each of which puts it four further along.
    motion.follow(stateOf(keyed("a", 4)), []);
    motion.follow(stateOf(keyed("a", 8)), []);
    motion.follow(stateOf(keyed("a", 12)), []);

    // 12 units a second while two moves wait, 8 while one does, then 4.
    motion.advance(1 / 3);
    expect(first(motion)).toBeCloseTo(4);
    motion.advance(1 / 2);
    expect(first(motion)).toBeCloseTo(8);
    motion.advance(1 / 2);
    expect(first(motion)).toBeCloseTo(10);
    expect(motion.moving).toBe(true);

    // 11/6 s in all: neither the 3 s of moves run one after the other, nor
    // the 1 s of a single move to where the node ends up.
    expect(1 / 3 + 1 / 2 + 1 / 2 + secondsToRest(motion)).toBeCloseTo(
      11 / 6,
      2,
    );
    expect(drawn(motion)).toEqual([12]);
  });

  it("runs ahead of a node that was told to move once, in the same states", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0), keyed("b", 0)));

    // `b` moves with the last firing only.
    motion.follow(stateOf(keyed("a", 4), keyed("b", 0)), []);
    motion.follow(stateOf(keyed("a", 8), keyed("b", 0)), []);
    motion.follow(stateOf(keyed("a", 12), keyed("b", 4)), []);

    // A third of a second in, `a` has covered a whole move and `b` a third of one.
    motion.advance(1 / 3);
    expect(first(motion)).toBeCloseTo(4);
    expect(drawn(motion)[1]).toBeCloseTo(4 / 3);
  });

  it("slows to the pace of one move on its last one, however many it covered before", () => {
    const paceOfLastMove = (moves: number): number => {
      const motion = new SceneMotion();
      motion.settle(stateOf(keyed("a", 0)));
      for (let move = 1; move <= moves; move++) {
        motion.follow(stateOf(keyed("a", 4 * move)), []);
      }
      const whole = secondsToRest(motion);
      // The harmonic series: a move's time over each count from `moves` down.
      let expected = 0;
      for (let waiting = moves; waiting >= 1; waiting--) {
        expected += 1 / waiting;
      }
      expect(whole).toBeCloseTo(expected, 2);
      return whole;
    };

    // A burst of 32 firings, the most one move of the view animates, takes
    // four times as long as one move, a quarter of that on its last move.
    expect(paceOfLastMove(1)).toBeCloseTo(1, 2);
    expect(paceOfLastMove(32)).toBeCloseTo(4.06, 2);
  });

  it("settles into an even pace, one move behind, when moves come evenly and twice as often as one lasts", () => {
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

    // It starts at half pace and closes on the pace of the firings.
    expect(covered.slice(0, 4)).toEqual([2, 3, 3.5, 3.75]);
    expect(covered.at(-1)).toBeCloseTo(4, 2);
    // By then it is drawn where the firing before the last one put it.
    expect(4 * 12 - first(motion)).toBeCloseTo(4, 2);
  });

  it("changes pace with every gap when moves come unevenly, as the firings of a stochastic run do", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0)));

    // Seconds from each firing to the next: three close ones, then a long gap.
    const gaps = [0.1, 0.1, 0.1, 2];
    const paces: number[] = [];
    gaps.forEach((gap, index) => {
      motion.follow(stateOf(keyed("a", 4 * (index + 1))), []);
      const from = first(motion);
      motion.advance(0.1);
      paces.push((first(motion) - from) / 0.1);
      motion.advance(gap - 0.1);
    });

    // Units a second in the tenth of a second after each firing.
    expect(paces.map((pace) => Math.round(pace))).toEqual([4, 8, 12, 16]);
  });

  it("stops at each place on the way when its moves ease in and out", () => {
    const motion = new SceneMotion();
    motion.settle(stateOf(keyed("a", 0, "inOut")));
    motion.follow(stateOf(keyed("a", 4, "inOut")), []);
    motion.follow(stateOf(keyed("a", 8, "inOut")), []);

    /** What it covers in the next hundredth of a second. */
    const step = (): number => {
      const from = first(motion);
      motion.advance(0.01);
      return first(motion) - from;
    };

    // Half way through the first move, which takes half a second here.
    motion.advance(0.24);
    const midway = step();
    // Around the place the first move ends at, a quarter of a second later.
    motion.advance(0.24);
    const arriving = step();

    expect(first(motion)).toBeCloseTo(4, 1);
    expect(arriving).toBeLessThan(midway / 20);
  });
});
