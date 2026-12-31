import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  lowerScene,
  placesOf,
  readHexColor,
} from "./animated-scene.test-helpers";
import { colorAlpha, colorOf } from "./color";
import { buildDrawList } from "./draw-list";
import {
  blendPoses,
  holderOf,
  poseOf,
  posedNode,
  samePose,
  sceneHolder,
  shiftPose,
} from "./pose";
import { readSceneState } from "./read-scene-state";
import { SceneMotion } from "./scene-motion";

import type { SceneNode, SceneVector } from "./scene";

const origin: SceneVector = [0, 0, 0];
const unit: SceneVector = [1, 1, 1];

const box = (
  position: SceneVector,
  rest: Partial<Extract<SceneNode, { kind: "box" }>> = {},
): Extract<SceneNode, { kind: "box" }> => ({
  kind: "box",
  position,
  rotation: origin,
  scale: unit,
  size: unit,
  color: "#000000",
  opacity: 1,
  ...rest,
});

/** To three decimals. Adding zero makes a negative zero a zero. */
const rounded = (vector: readonly number[]) =>
  vector.map((value) => Math.round(value * 1000) / 1000 + 0);

describe("the pose of a node", () => {
  it("is counted in the scene's own space, whatever group holds the node", () => {
    // A group two units up, turned a quarter about the vertical, twice the size.
    const holder = holderOf(sceneHolder, {
      position: [0, 2, 0],
      rotation: [0, Math.PI / 2, 0],
      scale: [2, 2, 2],
    });

    const pose = poseOf(box([1, 0, 0]), holder, readHexColor);

    // One unit along the group's x is two units along the scene's -z.
    expect(rounded(pose.position.toArray())).toEqual([0, 2, -2]);
    const placed = posedNode(box(origin), pose);
    expect(
      rounded(
        buildDrawList([placed]).solids[0]?.matrix.elements.slice(0, 3) ?? [],
      ),
    ).toEqual([0, 0, -2]);
    expect(placed.kind).toBe("box");
    expect(rounded(placed.kind === "box" ? placed.rotation : [])).toEqual(
      rounded([0, Math.PI / 2, 0]),
    );
  });

  it.each([Math.PI / 2, Math.PI / 4])(
    "keeps the full group transform at a turn of %s radians",
    (angle) => {
      const child = box([1, 2, 0], { rotation: [0, 0, angle] });
      const group = (width: number): Extract<SceneNode, { kind: "group" }> => ({
        kind: "group",
        position: [3, 0, 0],
        rotation: origin,
        scale: [width, 1, 1],
        children: [child],
      });
      const poseAt = (width: number) =>
        poseOf(child, holderOf(sceneHolder, group(width)), readHexColor);
      const matrix = (node: SceneNode) =>
        rounded(buildDrawList([node]).solids[0]?.matrix.elements ?? []);
      expect(matrix(posedNode(child, poseAt(2)))).toEqual(matrix(group(2)));
      const halfway = blendPoses(poseAt(0), poseAt(4), 0.5, 0);
      expect(matrix(posedNode(child, halfway))).toEqual(matrix(group(2)));
      const shifted = shiftPose(poseAt(0), poseAt(4), poseAt(3));
      expect(
        matrix(posedNode(child, blendPoses(shifted, poseAt(3), 0.5, 0))),
      ).toEqual(matrix(group(1)));
    },
  );

  it("holds the numbers of the node's own shape, its colour and its opacity", () => {
    const pose = poseOf(
      box(origin, { size: [1, 2, 3], color: "#ff0000", opacity: 0.5 }),
      sceneHolder,
      readHexColor,
    );

    expect(pose.shape).toEqual([1, 2, 3]);
    expect(pose.color?.getHexString()).toBe("ff0000");
    expect(pose.opacity).toBe(0.5);
  });

  it("places a label at a point, neither turned nor scaled", () => {
    const holder = holderOf(sceneHolder, {
      position: [3, 0, 0],
      rotation: origin,
      scale: [2, 2, 2],
    });
    const label: SceneNode = {
      kind: "label",
      position: [1, 1, 0],
      text: "Dock",
      color: "#111827",
      fontSize: 12,
    };

    const pose = poseOf(label, holder, readHexColor);

    expect(pose.position.toArray()).toEqual([5, 2, 0]);
    expect(pose.scale.toArray()).toEqual([1, 1, 1]);
    expect(posedNode(label, pose)).toEqual({
      ...label,
      position: [5, 2, 0],
    });
  });
});

describe("the way from one pose to another", () => {
  const from = poseOf(
    box([0, 0, 0], { size: [1, 1, 1], color: "#000000", opacity: 0 }),
    sceneHolder,
    readHexColor,
  );
  const to = poseOf(
    box([4, 0, 0], { size: [3, 1, 1], color: "#ffffff", opacity: 1 }),
    sceneHolder,
    readHexColor,
  );

  it("takes every number from what it was to what it is", () => {
    const halfway = blendPoses(from, to, 0.5, 0);

    expect(halfway.position.toArray()).toEqual([2, 0, 0]);
    expect(halfway.shape).toEqual([2, 1, 1]);
    expect(halfway.opacity).toBe(0.5);
    // Half way from black to white, as light is counted.
    expect(halfway.color?.r).toBeCloseTo(0.5);
    expect(samePose(blendPoses(from, to, 0, 0), from)).toBe(true);
    expect(samePose(blendPoses(from, to, 1, 0), to)).toBe(true);
  });

  it("raises the middle of the way by the lift, and neither end", () => {
    expect(blendPoses(from, to, 0.5, 2).position.y).toBe(2);
    expect(blendPoses(from, to, 0.25, 2).position.y).toBe(1.5);
    expect(blendPoses(from, to, 0, 2).position.y).toBe(0);
    expect(blendPoses(from, to, 1, 2).position.y).toBe(0);
  });

  it("turns the short way round", () => {
    const turned = poseOf(
      box(origin, { rotation: [0, Math.PI / 2, 0] }),
      sceneHolder,
      readHexColor,
    );
    const straight = poseOf(box(origin), sceneHolder, readHexColor);

    const halfway = posedNode(
      box(origin),
      blendPoses(straight, turned, 0.5, 0),
    );

    expect(rounded(halfway.kind === "box" ? halfway.rotation : [])).toEqual(
      rounded([0, Math.PI / 4, 0]),
    );
  });

  it("is moved whole by what leads from one pose to another, so the way between two poses is too", () => {
    const further = poseOf(
      box([5, 1, 0], {
        rotation: [0, Math.PI / 2, 0],
        size: [3, 1, 2],
        color: "#ffffff",
        opacity: 1,
      }),
      sceneHolder,
      readHexColor,
    );
    const halfway = blendPoses(from, to, 0.5, 0);

    // The place it was going to changed, half way there.
    const carried = blendPoses(shiftPose(from, to, further), further, 0.5, 0);

    // A unit further and a unit up, as the place is, and nothing else of it.
    expect(rounded(carried.position.toArray())).toEqual([3, 1, 0]);
    expect(carried.shape).toEqual([2, 1, 2]);
    expect(carried.opacity).toBe(halfway.opacity);
    expect(carried.color?.r).toBeCloseTo(0.5);
    // Turned as far as the place is, from where it was turned to.
    const placed = posedNode(box(origin), carried);
    expect(rounded(placed.kind === "box" ? placed.rotation : [])).toEqual(
      rounded([0, Math.PI / 2, 0]),
    );
    expect(samePose(shiftPose(from, to, to), from)).toBe(true);
  });

  it("clamps only the drawn font size when an entering label shrinks", () => {
    const label: SceneNode = {
      kind: "label",
      position: origin,
      text: "Dock",
      color: "#111827",
      fontSize: 10,
    };
    const target = poseOf(label, sceneHolder, readHexColor);
    const start = shiftPose(
      { ...target, shape: [0] },
      { ...target, shape: [40] },
      target,
    );
    expect(start.shape).toEqual([-30]);
    expect(posedNode(label, blendPoses(start, target, 0.5, 0))).toMatchObject({
      fontSize: 0,
    });
    expect(posedNode(label, blendPoses(start, target, 0.875, 0))).toMatchObject(
      { fontSize: 5 },
    );
  });

  it("keeps a shifted fade within the opacity range without changing its pace", () => {
    const target = { ...to, opacity: 0.5 };
    const fadeIn = shiftPose(from, to, target);
    const fadeOut = shiftPose(to, from, target);

    expect(blendPoses(fadeIn, target, 0.25, 0).opacity).toBe(0);
    expect(blendPoses(fadeOut, target, 0.25, 0).opacity).toBe(1);
    expect(blendPoses(fadeIn, target, 0.75, 0).opacity).toBe(0.25);
    expect(blendPoses(fadeOut, target, 0.75, 0).opacity).toBe(0.75);
  });

  it("shifts a colour down as far as up, and keeps the drawn colour in range", () => {
    // From black to white, as light is counted, to a white turned darker.
    const dimmer = {
      ...to,
      color: to.color?.clone().multiplyScalar(0.8) ?? null,
    };
    const darker = {
      ...to,
      color: to.color?.clone().multiplyScalar(0.5) ?? null,
    };

    // Half way, the start moves down by a fifth with the target.
    expect(
      blendPoses(shiftPose(from, to, dimmer), dimmer, 0.5, 0).color?.r,
    ).toBeCloseTo(0.3);
    // A quarter of the way, the shifted start is below black.
    expect(
      blendPoses(shiftPose(from, to, darker), darker, 0.25, 0).color?.r,
    ).toBe(0);
  });

  it("leaves the numbers of another kind of node as they are", () => {
    const sphere: SceneNode = {
      kind: "sphere",
      position: origin,
      rotation: origin,
      scale: unit,
      radius: 2,
      color: "#000000",
      opacity: 1,
    };
    const round = poseOf(sphere, sceneHolder, readHexColor);

    expect(blendPoses(from, round, 0.5, 0).shape).toEqual([2]);
  });

  it("takes a scale of zero, which a matrix could not be read back from", () => {
    const hidden = poseOf(
      box(origin, { scale: [0, 0, 0] }),
      holderOf(sceneHolder, {
        position: origin,
        rotation: [0, 1, 0],
        scale: unit,
      }),
      readHexColor,
    );

    const placed = posedNode(box(origin), blendPoses(hidden, to, 0.5, 0));

    expect(placed.kind === "box" ? placed.scale : []).toEqual([0.5, 0.5, 0.5]);
    expect(
      (placed.kind === "box" ? placed.rotation : []).every(Number.isFinite),
    ).toBe(true);
  });
});

describe("CSS alpha in keyed poses", () => {
  beforeAll(() => {
    // Only normalize the CSS forms these cases use; no canvas exists in Node.
    let fill = "";
    const context = {
      get fillStyle() {
        return fill;
      },
      set fillStyle(css: string) {
        fill =
          css === "transparent"
            ? "rgba(0, 0, 0, 0)"
            : css.replace(/,\s*/gu, ", ");
      },
    };
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => context }),
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  const read = (element: string) =>
    readSceneState(
      lowerScene(`return <Visualizer.Scene>${element}</Visualizer.Scene>;`),
      { places: placesOf({}), parameters: {}, width: 400, height: 300 },
      [],
      colorOf,
    ).state;

  it.each([
    ["duration: 1", 0.125],
    ["position: [2, 0, 0]", 0.125],
    ["opacity: 0.8", 0.2],
    ['color: "rgba(255, 0, 0, 0.5)"', 0.25],
    ['color: "transparent", opacity: 0.8', 0],
  ])(
    "inherits the other attributes for enter/exit {{ %s }}",
    (fields, opacity) => {
      const state =
        read(`<box key="a" color="rgba(255, 0, 0, 0.25)" opacity={0.5}
      enter={{ ${fields} }} exit={{ ${fields} }} />`);
      const [keyed] = state.keyed;
      expect(keyed?.pose.opacity).toBe(0.125);
      expect(keyed?.enter?.pose.opacity).toBeCloseTo(opacity);
      expect(keyed?.exit([])?.pose.opacity).toBeCloseTo(opacity);
    },
  );

  it("animates an alpha-only change and emits effective solid opacity", () => {
    const motion = new SceneMotion();
    motion.settle(read('<box key="a" color="transparent" opacity={0.5} />'));
    motion.follow(
      read(`<box key="a" color="rgba(0, 0, 0, 0.5)" opacity={0.5}
      move={{ duration: 1, ease: "linear" }} />`),
      [],
    );
    expect(motion.moving).toBe(true);
    motion.advance(0.5);
    expect(motion.scene().nodes[0]).toMatchObject({
      color: "#000000",
      opacity: 0.125,
    });
    motion.advance(0.5);
    expect(motion.scene().nodes[0]).toMatchObject({
      color: "#000000",
      opacity: 0.25,
    });
    const [posed] = motion.scene().nodes;
    if (!posed) {
      throw new Error("Expected a solid");
    }
    expect(poseOf(posed, sceneHolder, colorOf).opacity).toBe(0.25);
  });

  it("retains label alpha at rest and through enter and exit", () => {
    const motion = new SceneMotion();
    const initial = read(`<label key="a" color="rgba(255, 0, 0, 0.5)"
      enter={{ color: "transparent", duration: 1, ease: "linear" }}
      exit={{ color: "transparent", duration: 1, ease: "linear" }}>Dock</label>`);
    const alpha = () => {
      const [label] = motion.scene().nodes;
      if (label?.kind !== "label") {
        throw new Error("Expected a label");
      }
      return colorAlpha(colorOf(label.color));
    };
    motion.settle(initial);
    expect(alpha()).toBe(0.5);
    motion.settle(read(""));
    motion.follow(initial, []);
    expect(alpha()).toBe(0);
    motion.advance(0.5);
    expect(alpha()).toBe(0.25);
    motion.advance(0.5);
    expect(alpha()).toBe(0.5);
    motion.follow(read(""), []);
    motion.advance(0.5);
    expect(alpha()).toBe(0.25);
    motion.advance(0.5);
    expect(motion.scene().nodes).toEqual([]);
  });
});
