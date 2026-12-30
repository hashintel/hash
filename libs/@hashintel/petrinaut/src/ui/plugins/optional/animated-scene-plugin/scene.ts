/**
 * A scene as data: the nodes it draws with every default filled in, the
 * options of its root, and the files of its models.
 *
 * The checker refused what it could see in the code. A value the code
 * computes for one state is checked here, and one its element cannot take
 * throws a message for the person who wrote the code.
 *
 * A model's file is the one thing a scene loads. Its URL is read from the
 * code, never computed, so it cannot carry a token's values to another host.
 */
import {
  getOwn,
  VIEW_FRAGMENT_TAG,
  ViewElementValue,
} from "@hashintel/petrinaut-core";

import { isSceneRoot } from "./language";

import type {
  HirValue,
  ViewHir,
  ViewNode,
  ViewValue,
} from "@hashintel/petrinaut-core";
import type { HirExpr, Span } from "@hashintel/petrinaut-core/hir";
import type { Matrix4 } from "three";

export type SceneVector = readonly [x: number, y: number, z: number];

/** Where a viewer stands, and how it sees. */
export type SceneView = {
  projection: "perspective" | "orthographic";
  /** Where the viewer stands. Absent: far enough back to see everything drawn. */
  camera?: SceneVector;
  /** The point the viewer looks at. Absent: the middle of what is drawn. */
  target?: SceneVector;
};

/**
 * A camera of a scene the person can pick by name: a view in place of the
 * root's, which also leaves out the elements of some layers.
 */
export type SceneCamera = Partial<SceneView> & {
  /** The layers it leaves out. */
  hide: ReadonlySet<string>;
  /**
   * The most speed play goes while it is picked, by the name of a place:
   * while that place holds a token.
   */
  maxSpeed: ReadonlyMap<string, number>;
};

export type VisualizerSceneOptions = SceneView & {
  backgroundColor?: string;
  navigation: "none" | "orbit";
  /** The cameras by name, in the order the code writes them. The first is the one a picture opens with. */
  cameras?: ReadonlyMap<string, SceneCamera>;
};

export type Placed = {
  position: SceneVector;
  /** World-space stretch and shear carried by a node lifted out of its groups. */
  stretch?: Matrix4;
  /** Radians about `x`, `y` and `z`: Euler angles in the order `XYZ`. */
  rotation: SceneVector;
  scale: SceneVector;
};

type Painted = { color: string; opacity: number };

/**
 * The text shown while the pointer is over the node: its own, or that of the
 * nearest group around it that has one.
 */
export type SceneTooltip = { text: string };

export type Hoverable = { tooltip?: SceneTooltip };

/**
 * The layer a node is in: its own, or that of the nearest group around it
 * that has one. A camera can leave out the nodes of a layer.
 */
type Layered = { layer?: string };

export type SceneNode = Layered &
  (
    | (Placed & { kind: "group"; children: readonly SceneNode[] })
    | (Placed & Painted & Hoverable & { kind: "box"; size: SceneVector })
    | (Placed & Painted & Hoverable & { kind: "sphere"; radius: number })
    | (Placed &
        Painted &
        Hoverable & {
          kind: "cylinder" | "cone";
          radius: number;
          height: number;
        })
    | (Placed &
        Hoverable & {
          kind: "model";
          /** The name the scene's root declares the model under. */
          name: string;
          /** The length of its longest side, or `null` to keep the file's units. */
          size: number | null;
        })
    | {
        kind: "label";
        position: SceneVector;
        text: string;
        color: string;
        /** In pixels of the picture, whatever the distance. */
        fontSize: number;
      }
  );

export type VisualizerScene = {
  options: VisualizerSceneOptions;
  nodes: readonly SceneNode[];
};

/** The models a scene declares: where the file of each name is. */
export type SceneModels = ReadonlyMap<string, string>;

/** The most cameras one scene names: each is an option of a menu over the picture. */
export const maxSceneCameras = 20;

/** The longest name of a camera, which its menu shows. */
export const maxSceneCameraNameLength = 40;

/** What is wrong with the name of a camera, or `null` when its menu can show it. */
export const cameraNameProblem = (name: string): string | null =>
  name.trim() === "" || name.length > maxSceneCameraNameLength
    ? `A camera's name is what its menu shows: give it 1 to ${maxSceneCameraNameLength} characters.`
    : null;

/** The most models one scene declares: each is a file to load and to hold. */
export const maxSceneModels = 50;

const binaryGltfData =
  /^data:(?:model\/gltf-binary|application\/octet-stream);base64,/iu;

/**
 * Whether a model's file can be read from `url`: an `http(s)` address, a
 * path on the host that serves the editor, or a `data:` URL that holds a
 * binary glTF.
 */
export const isSceneModelUrl = (url: string): boolean => {
  if (url.trim() === "") {
    return false;
  }
  try {
    // Compilation also runs without a document. Resolve relative paths only
    // to check their syntax; the picture uses the actual document base.
    const { protocol } = new URL(url, "https://example.invalid/");
    return protocol === "data:"
      ? binaryGltfData.test(url)
      : protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

/** What is wrong with a model a scene declares, and where in the code. */
type ModelProblem = { message: string; span: Span };

/**
 * The models a lowered scene declares, read from its code without running
 * it, and what is wrong with each declaration it refuses.
 */
export const readSceneModels = (
  view: ViewHir,
): { models: SceneModels; problems: readonly ModelProblem[] } => {
  const models = new Map<string, string>();
  const problems: ModelProblem[] = [];

  const declare = (value: HirExpr) => {
    if (value.kind !== "recordLit") {
      problems.push({
        span: value.span,
        message:
          '`models` lists each model as a name and a URL, as in `{{ Truck: "/models/truck.glb" }}`.',
      });
      return;
    }
    for (const { key, value: url } of value.entries) {
      const previous = models.get(key);
      if (models.size === maxSceneModels && previous === undefined) {
        problems.push({
          span: url.span,
          message: `A scene declares at most ${maxSceneModels} models.`,
        });
        return;
      }
      if (url.kind !== "stringLit") {
        problems.push({
          span: url.span,
          message: `The URL of \`${key}\` must be written out as a string: a model's file cannot depend on a value.`,
        });
      } else if (!isSceneModelUrl(url.value)) {
        problems.push({
          span: url.span,
          message: `\`${key}\` needs an http(s) address, a path, or a \`data:\` URL that holds a binary glTF.`,
        });
      } else if (previous !== undefined && previous !== url.value) {
        problems.push({
          span: url.span,
          message: `The model \`${key}\` must have the same URL in every branch.`,
        });
      } else {
        models.set(key, url.value);
      }
    }
  };

  const visit = (node: ViewNode): void => {
    switch (node.kind) {
      case "element": {
        // Only the root declares models, and nothing holds the root.
        const declared = isSceneRoot(node.tag)
          ? node.attributes.find(({ name }) => name === "models")
          : undefined;
        if (declared) {
          declare(declared.value);
        }
        return;
      }
      case "cond":
        visit(node.thenBranch);
        visit(node.elseBranch);
        return;
      case "and":
      case "map":
      case "let":
        visit(node.body);
        return;
      case "text":
      case "expr":
      case "empty":
    }
  };
  visit(view.body);
  return { models, problems };
};

const isObject = (value: unknown): value is Record<string, HirValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const toVector = (value: unknown): SceneVector | null => {
  if (!Array.isArray(value) || value.length !== 3) {
    return null;
  }
  const [x, y, z] = value as readonly unknown[];
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)
    ? [x, y, z]
    : null;
};

const defaultColor = "#9ca3af";
const labelColor = "#111827";
const origin: SceneVector = [0, 0, 0];
const unit: SceneVector = [1, 1, 1];

/** Reads the attributes of one element. One that is unset or `null` has its default. */
class Attributes {
  constructor(
    private readonly element: ViewElementValue,
    /** What a message calls the element. */
    private readonly owner = `\`<${element.tag}>\``,
  ) {}

  private read<Value, Fallback>(
    name: string,
    fallback: Fallback,
    parse: (value: HirValue) => Value | null,
    takes: string,
  ): Value | Fallback {
    const value = this.element.attributes.get(name) ?? null;
    if (value === null) {
      return fallback;
    }
    const parsed = parse(value);
    if (parsed === null) {
      throw new Error(`\`${name}\` of ${this.owner} takes ${takes}.`);
    }
    return parsed;
  }

  vector<Fallback>(name: string, fallback: Fallback): SceneVector | Fallback {
    return this.read(
      name,
      fallback,
      toVector,
      "three numbers, as in `[0, 1, 0]`",
    );
  }

  size(name: string, fallback: SceneVector): SceneVector {
    return this.read(
      name,
      fallback,
      (value) =>
        isFiniteNumber(value) ? [value, value, value] : toVector(value),
      "a number, or three numbers as in `[1, 2, 1]`",
    );
  }

  number<Fallback>(name: string, fallback: Fallback): number | Fallback {
    return this.read(
      name,
      fallback,
      (value) => (isFiniteNumber(value) ? value : null),
      "a number",
    );
  }

  text<Fallback>(name: string, fallback: Fallback): string | Fallback {
    return this.read(
      name,
      fallback,
      (value) => (typeof value === "string" ? value : null),
      "a string",
    );
  }

  oneOf<const Name extends string, Fallback = Name>(
    name: string,
    names: readonly Name[],
    fallback: Fallback,
  ): Name | Fallback {
    return this.read(
      name,
      fallback,
      (value) => names.find((candidate) => candidate === value) ?? null,
      names.map((candidate) => `\`"${candidate}"\``).join(" or "),
    );
  }

  /** The cameras a root names, each read as a field of `cameras`. */
  cameras(): ReadonlyMap<string, SceneCamera> | undefined {
    const takes =
      'an object of named cameras, as in `{{ Overview: { camera: [0, 4, 8] }, "Close up": { camera: [1, 1, 2], hide: { walls: true } } }}`';
    return this.read(
      "cameras",
      undefined,
      (value) => {
        if (!isObject(value)) {
          return null;
        }
        const named = Object.entries(value);
        if (named.length > maxSceneCameras) {
          throw new Error(
            `A scene names at most ${maxSceneCameras} cameras, and this one names ${named.length}.`,
          );
        }
        const cameras = new Map<string, SceneCamera>();
        for (const [name, fields] of named) {
          const problem = cameraNameProblem(name);
          if (problem !== null) {
            throw new Error(problem);
          }
          if (!isObject(fields)) {
            return null;
          }
          const camera = new Attributes(
            new ViewElementValue(
              "camera",
              new Map(Object.entries(fields)),
              undefined,
              [],
            ),
            `the camera \`${name}\``,
          );
          // Records the code writes have no prototype; read only own fields
          // all the same, as every record keyed by the code's names is read.
          const hide = getOwn(fields, "hide") ?? null;
          if (
            hide !== null &&
            (!isObject(hide) ||
              Object.values(hide).some((hidden) => typeof hidden !== "boolean"))
          ) {
            return null;
          }
          const maxSpeed = getOwn(fields, "maxSpeed") ?? null;
          if (maxSpeed !== null && !isObject(maxSpeed)) {
            return null;
          }
          const limits = Object.entries(maxSpeed ?? {});
          if (
            limits.some(([, speed]) => !isFiniteNumber(speed) || speed <= 0)
          ) {
            throw new Error(
              `The camera \`${name}\` limits a place to a speed that is not a number above 0. Write \`maxSpeed\` as simulated seconds per second, such as \`{ Labelling: 0.01 }\`.`,
            );
          }
          cameras.set(name, {
            projection: camera.oneOf(
              "projection",
              ["perspective", "orthographic"],
              undefined,
            ),
            camera: camera.vector("camera", undefined),
            target: camera.vector("target", undefined),
            hide: new Set(
              Object.entries(hide ?? {})
                .filter(([, hidden]) => hidden)
                .map(([layer]) => layer),
            ),
            maxSpeed: new Map(limits as [string, number][]),
          });
        }
        return cameras.size > 0 ? cameras : undefined;
      },
      takes,
    );
  }

  placed(): Placed {
    return {
      position: this.vector("position", origin),
      rotation: this.vector("rotation", origin),
      scale: this.size("scale", unit),
    };
  }

  painted(): Painted {
    return {
      color: this.text("color", defaultColor),
      opacity: Math.min(1, Math.max(0, this.number("opacity", 1))),
    };
  }
}

export const readSceneOptions = (
  root: ViewElementValue,
): VisualizerSceneOptions => {
  const attributes = new Attributes(root);
  return {
    backgroundColor: attributes.text("backgroundColor", undefined),
    navigation: attributes.oneOf("navigation", ["none", "orbit"], "none"),
    projection: attributes.oneOf(
      "projection",
      ["perspective", "orthographic"],
      "perspective",
    ),
    camera: attributes.vector("camera", undefined),
    target: attributes.vector("target", undefined),
    cameras: attributes.cameras(),
  };
};

/** The text a label's children write, as React would write them. */
const labelText = (children: readonly ViewValue[]): string =>
  children
    .map((child): string => {
      if (child === null || typeof child === "boolean") {
        return "";
      }
      if (Array.isArray(child)) {
        return labelText(child as readonly ViewValue[]);
      }
      if (typeof child === "object") {
        throw new Error("A `<label>` holds text, not elements.");
      }
      return String(child);
    })
    .join("");

/** Called with each node and the element it was read from, what a group holds before the group. */
type OnNode = (node: SceneNode, element: ViewElementValue) => void;

/** What a group passes to the nodes it holds. */
type Inherited = { tooltip?: SceneTooltip; layer?: string };

const readShape = (
  { tag, children }: ViewElementValue,
  attributes: Attributes,
  onNode: OnNode | undefined,
  { tooltip, layer }: Inherited,
): SceneNode => {
  switch (tag) {
    case "group":
      return {
        kind: tag,
        ...attributes.placed(),
        // eslint-disable-next-line no-use-before-define -- mutual recursion
        children: readSceneNodes(children, onNode, { tooltip, layer }),
      };
    case "box":
      return {
        kind: tag,
        ...attributes.placed(),
        ...attributes.painted(),
        tooltip,
        size: attributes.size("size", unit),
      };
    case "sphere":
      return {
        kind: tag,
        ...attributes.placed(),
        ...attributes.painted(),
        tooltip,
        radius: attributes.number("radius", 0.5),
      };
    case "cylinder":
    case "cone":
      return {
        kind: tag,
        ...attributes.placed(),
        ...attributes.painted(),
        tooltip,
        radius: attributes.number("radius", 0.5),
        height: attributes.number("height", 1),
      };
    case "model":
      return {
        kind: tag,
        ...attributes.placed(),
        tooltip,
        name: attributes.text("name", ""),
        size: attributes.number("size", null),
      };
    case "label":
      return {
        kind: tag,
        position: attributes.vector("position", origin),
        text: labelText(children),
        color: attributes.text("color", labelColor),
        fontSize: attributes.number("fontSize", 12),
      };
    default:
      throw new Error(`\`<${tag}>\` is not an element of a scene.`);
  }
};

const readNode = (
  element: ViewElementValue,
  onNode?: OnNode,
  inherited: Inherited = {},
): SceneNode => {
  const attributes = new Attributes(element);
  // `condition && "text"` passes the checker, and is a boolean without its text.
  const text =
    typeof element.attributes.get("tooltip") === "boolean"
      ? undefined
      : attributes.text("tooltip", undefined);
  const tooltip =
    text === undefined ? inherited.tooltip : text ? { text } : undefined;
  const layer = attributes.text("layer", inherited.layer);
  const shape = readShape(element, attributes, onNode, { tooltip, layer });
  return layer === undefined ? shape : { ...shape, layer };
};

/**
 * Reads element values as the nodes of a scene. `inherited` is the tooltip
 * and the layer of the group that holds them.
 */
export const readSceneNodes = (
  children: readonly ViewValue[],
  onNode?: OnNode,
  inherited?: Inherited,
): SceneNode[] =>
  children.flatMap((child): SceneNode[] => {
    if (child === null || typeof child === "boolean") {
      return [];
    }
    if (Array.isArray(child)) {
      return readSceneNodes(child as readonly ViewValue[], onNode, inherited);
    }
    if (!(child instanceof ViewElementValue)) {
      throw new Error("A scene draws elements. Write text inside a `<label>`.");
    }
    if (child.tag === VIEW_FRAGMENT_TAG) {
      return readSceneNodes(child.children, onNode, inherited);
    }
    const node = readNode(child, onNode, inherited);
    onNode?.(node, child);
    return [node];
  });
