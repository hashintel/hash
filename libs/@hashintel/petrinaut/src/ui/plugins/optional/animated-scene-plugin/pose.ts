/**
 * The pose of a node: every number that can go from one value to another,
 * counted in the scene's own space so that a node can travel between two
 * groups.
 *
 * A pose holds where the node is, how it is turned and scaled, the numbers
 * of its own shape, its colour and its opacity. What a node has that is no
 * number, such as the text of a label or the name of a model, stays with the
 * node.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

import { colorAlpha } from "./color";
import { placement } from "./draw-list";

import type { Placed, SceneNode, SceneVector } from "./scene";
import type { Color } from "three";

export type Pose = {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
  readonly stretch: Matrix4;
  readonly scale: Vector3;
  /** A box's size, a radius and a height, a font size: what the node's kind has. */
  readonly shape: readonly number[];
  /** `null` for a node that has no colour of its own: a group, a model. */
  readonly color: Color | null;
  readonly opacity: number;
};

/** Reads a CSS colour. The colour it gives is not changed by a pose. */
export type ColorReader = (css: string) => Color;

/**
 * The placement of what holds a node: where the node's own position, turn
 * and scale are counted from.
 *
 * Keep the turn separately for shortest-path interpolation. Removing only
 * that turn from the linear transform preserves shear even at zero scale.
 */
export type Holder = {
  readonly matrix: Matrix4;
  readonly quaternion: Quaternion;
  readonly stretch: Matrix4;
};

const identity = new Matrix4();

/** The scene itself, which holds what no group does. */
export const sceneHolder: Holder = {
  matrix: new Matrix4(),
  quaternion: new Quaternion(),
  stretch: identity,
};

const quaternionOf = ([x, y, z]: SceneVector): Quaternion =>
  new Quaternion().setFromEuler(new Euler(x, y, z));

/** The placement of `group`, held by `holder`, for the nodes inside it. */
export const holderOf = (holder: Holder, group: Placed): Holder => {
  const matrix = placement(holder.matrix, group);
  const quaternion = holder.quaternion
    .clone()
    .multiply(quaternionOf(group.rotation));
  // A group with no scaling adds only a turn, already in the quaternion.
  const stretch = group.scale.every((factor) => factor === 1)
    ? holder.stretch
    : new Matrix4()
        .makeRotationFromQuaternion(quaternion.clone().invert())
        .premultiply(matrix)
        .setPosition(0, 0, 0);
  return { matrix, quaternion, stretch };
};

const shapeOf = (node: SceneNode): number[] => {
  switch (node.kind) {
    case "box":
      return [...node.size];
    case "sphere":
      return [node.radius];
    case "cylinder":
    case "cone":
      return [node.radius, node.height];
    case "model":
      return node.size === null ? [] : [node.size];
    case "label":
      return [node.fontSize];
    case "group":
      return [];
  }
};

export const poseOf = (
  node: SceneNode,
  holder: Holder,
  readColor: ColorReader,
): Pose => {
  const position = new Vector3(...node.position).applyMatrix4(holder.matrix);
  const shape = shapeOf(node);
  const color = "color" in node ? readColor(node.color) : null;
  const alpha = color ? colorAlpha(color) : 1;
  if (node.kind === "label") {
    // A label faces the viewer at a point: it is neither turned nor scaled.
    return {
      position,
      quaternion: new Quaternion(),
      stretch: identity,
      scale: new Vector3(1, 1, 1),
      shape,
      color,
      opacity: alpha,
    };
  }
  const painted = node.kind !== "group" && node.kind !== "model";
  return {
    position,
    quaternion: holder.quaternion.clone().multiply(quaternionOf(node.rotation)),
    stretch: holder.stretch,
    scale: new Vector3(...node.scale),
    shape,
    color,
    // A pose interpolates effective opacity. posedNode emits RGB for solids
    // so drawing the pose does not apply the original CSS alpha a second time.
    opacity: painted ? node.opacity * alpha : 1,
  };
};

const between = (from: number, to: number, progress: number): number =>
  from + (to - from) * progress;

const unit = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * The pose `progress` of the way from one pose to another, `0` to `1`. The
 * turn goes the short way round. `lift` raises the middle of the way by that
 * much, for a node that is carried over what stands between.
 */
export const blendPoses = (
  from: Pose,
  to: Pose,
  progress: number,
  lift: number,
): Pose => {
  const position = from.position.clone().lerp(to.position, progress);
  position.y += lift * 4 * progress * (1 - progress);
  return {
    position,
    quaternion: from.quaternion.clone().slerp(to.quaternion, progress),
    stretch: from.stretch.equals(to.stretch)
      ? from.stretch
      : new Matrix4().fromArray(
          from.stretch.elements.map((value, index) =>
            between(value, to.stretch.elements[index] ?? value, progress),
          ),
        ),
    scale: from.scale.clone().lerp(to.scale, progress),
    // A node of another kind has other numbers, which nothing leads to.
    shape:
      from.shape.length === to.shape.length
        ? to.shape.map((value, index) =>
            between(from.shape[index] ?? value, value, progress),
          )
        : to.shape,
    // Drift can shift the start outside [0, 1]. Clamp only the drawn value.
    color:
      from.color && to.color
        ? from.color
            .clone()
            .setRGB(
              unit(between(from.color.r, to.color.r, progress)),
              unit(between(from.color.g, to.color.g, progress)),
              unit(between(from.color.b, to.color.b, progress)),
            )
        : to.color,
    opacity: unit(between(from.opacity, to.opacity, progress)),
  };
};

/**
 * `pose` moved by what leads from `from` to `to`: every number of it changes
 * by as much as theirs do, and its turn by the turn between them.
 */
export const shiftPose = (pose: Pose, from: Pose, to: Pose): Pose => ({
  position: pose.position.clone().add(to.position).sub(from.position),
  quaternion: to.quaternion
    .clone()
    .multiply(from.quaternion.clone().invert())
    .multiply(pose.quaternion),
  stretch: from.stretch.equals(to.stretch)
    ? pose.stretch
    : new Matrix4().fromArray(
        pose.stretch.elements.map(
          (value, index) =>
            value +
            (to.stretch.elements[index] ?? 0) -
            (from.stretch.elements[index] ?? 0),
        ),
      ),
  scale: pose.scale.clone().add(to.scale).sub(from.scale),
  shape:
    pose.shape.length === to.shape.length &&
    from.shape.length === to.shape.length
      ? to.shape.map(
          (value, index) =>
            (pose.shape[index] ?? value) + value - (from.shape[index] ?? value),
        )
      : to.shape,
  // Signed: `Color.sub` would clamp a channel that falls below zero.
  color:
    pose.color && from.color && to.color
      ? pose.color
          .clone()
          .setRGB(
            pose.color.r + to.color.r - from.color.r,
            pose.color.g + to.color.g - from.color.g,
            pose.color.b + to.color.b - from.color.b,
          )
      : to.color,
  opacity: pose.opacity + to.opacity - from.opacity,
});

export const samePose = (one: Pose, other: Pose): boolean =>
  one.position.equals(other.position) &&
  one.quaternion.equals(other.quaternion) &&
  one.stretch.equals(other.stretch) &&
  one.scale.equals(other.scale) &&
  one.opacity === other.opacity &&
  one.shape.length === other.shape.length &&
  one.shape.every((value, index) => value === other.shape[index]) &&
  (one.color && other.color
    ? one.color.equals(other.color)
    : one.color === other.color);

const tupleOf = ({ x, y, z }: { x: number; y: number; z: number }) =>
  [x, y, z] as const;

/**
 * `node` in `pose`, as a node of the scene itself: its position, turn and
 * scale are the pose's, counted from the scene and not from a group.
 */
export const posedNode = (node: SceneNode, pose: Pose): SceneNode => {
  const position = tupleOf(pose.position);
  const [first = 0, second = 0, third = 0] = pose.shape;
  const color = pose.color ? `#${pose.color.getHexString()}` : undefined;
  if (node.kind === "label") {
    return {
      ...node,
      position,
      color:
        pose.color && pose.opacity < 1
          ? pose.color
              .getStyle()
              .replace("rgb(", "rgba(")
              .replace(")", `,${pose.opacity})`)
          : (color ?? node.color),
      fontSize: Math.max(0, first),
    };
  }
  const placed = {
    position,
    ...(pose.stretch === identity ? {} : { stretch: pose.stretch }),
    rotation: tupleOf(new Euler().setFromQuaternion(pose.quaternion)),
    scale: tupleOf(pose.scale),
  };
  switch (node.kind) {
    case "group":
      return { ...node, ...placed };
    case "model":
      return { ...node, ...placed, size: node.size === null ? null : first };
    case "box":
      return {
        ...node,
        ...placed,
        color: color ?? node.color,
        opacity: pose.opacity,
        size: [first, second, third],
      };
    case "sphere":
      return {
        ...node,
        ...placed,
        color: color ?? node.color,
        opacity: pose.opacity,
        radius: first,
      };
    case "cylinder":
    case "cone":
      return {
        ...node,
        ...placed,
        color: color ?? node.color,
        opacity: pose.opacity,
        radius: first,
        height: second,
      };
  }
};
