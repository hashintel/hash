/**
 * Flattens a scene into what is drawn: every solid, model and label with
 * the matrix that places it in the world. Groups are gone after this, so
 * the renderer draws lists, not a tree, and can batch each list by shape.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

import type { Hoverable, Placed, SceneNode, SceneVector } from "./scene";

export type SolidShape = "box" | "sphere" | "cylinder" | "cone";

/**
 * A solid to draw. Its matrix carries its own dimensions, so every solid of
 * one shape is the same unit mesh under a different matrix.
 */
export type SolidDraw = Hoverable & {
  shape: SolidShape;
  matrix: Matrix4;
  color: string;
  opacity: number;
};

export type ModelDraw = Hoverable & {
  name: string;
  matrix: Matrix4;
  size: number | null;
};

export type LabelDraw = {
  position: Vector3;
  text: string;
  color: string;
  fontSize: number;
};

export type DrawList = {
  solids: SolidDraw[];
  models: ModelDraw[];
  labels: LabelDraw[];
};

const quaternion = new Quaternion();
const euler = new Euler();
const origin = new Vector3();

const toVector3 = ([x, y, z]: SceneVector): Vector3 => new Vector3(x, y, z);

/** The matrix that places `node` in the world, given the one of what holds it. */
export const placement = (parent: Matrix4, node: Placed): Matrix4 => {
  const [x, y, z] = node.rotation;
  const matrix = new Matrix4().compose(
    origin,
    quaternion.setFromEuler(euler.set(x, y, z)),
    toVector3(node.scale),
  );
  if (node.stretch) {
    matrix.premultiply(node.stretch);
  }
  return matrix.setPosition(...node.position).premultiply(parent);
};

/**
 * The scale that turns a unit mesh into the solid: a cube of side 1, a
 * sphere of radius 1, a cylinder and a cone of radius 1 and height 1.
 */
const dimensionsOf = (
  node: Extract<SceneNode, { kind: SolidShape }>,
): Vector3 => {
  switch (node.kind) {
    case "box":
      return toVector3(node.size);
    case "sphere":
      return new Vector3(node.radius, node.radius, node.radius);
    case "cylinder":
    case "cone":
      return new Vector3(node.radius, node.height, node.radius);
  }
};

const collect = (
  nodes: readonly SceneNode[],
  parent: Matrix4,
  list: DrawList,
): void => {
  for (const node of nodes) {
    switch (node.kind) {
      case "group":
        collect(node.children, placement(parent, node), list);
        break;
      case "label":
        list.labels.push({
          position: toVector3(node.position).applyMatrix4(parent),
          text: node.text,
          color: node.color,
          fontSize: node.fontSize,
        });
        break;
      case "model":
        list.models.push({
          name: node.name,
          matrix: placement(parent, node),
          size: node.size,
          tooltip: node.tooltip,
        });
        break;
      default:
        list.solids.push({
          shape: node.kind,
          matrix: placement(parent, node).scale(dimensionsOf(node)),
          color: node.color,
          opacity: node.opacity,
          tooltip: node.tooltip,
        });
    }
  }
};

export const buildDrawList = (nodes: readonly SceneNode[]): DrawList => {
  const list: DrawList = { solids: [], models: [], labels: [] };
  collect(nodes, new Matrix4(), list);
  return list;
};
