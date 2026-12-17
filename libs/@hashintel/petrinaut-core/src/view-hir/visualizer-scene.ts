/**
 * The 3D root of a visualizer, `<Visualizer.Scene>`: its options, the model
 * files it declares, and the scene a drawn frame reads as.
 *
 * A scene is plain data. `readVisualizerScene` turns the element values the
 * interpreter produced into a tree of nodes with every default filled in.
 * A frame holds nothing of the frame before it: a node carries its
 * element's `key`, and whatever draws two frames in turn tells by it that a
 * shape is the same in both.
 *
 * A scene is the one picture that loads a resource: the files of its
 * models. The root lists them, each a name and a URL written out in full
 * (`models={{ Truck: "/models/truck.glb" }}`), and an element picks one by
 * name. A URL is never computed, so it cannot carry a token's values to
 * another host, and reading the code is enough to know what a document
 * loads: `sceneModelsOfView` reads that list from the lowered code, without
 * running it.
 */
import { ViewElementValue } from "./interpret-view";
import {
  isSceneElementTag,
  sceneAttributeKind,
  sceneAttributeKindHints,
} from "./scene-elements";
import { isSafeViewValue } from "./view-elements";
import { VIEW_FRAGMENT_TAG } from "./view-hir";

import type { HirExpr, Span } from "../hir/hir";
import type { HirValue } from "../hir/interpret";
import type { ViewValue } from "./interpret-view";
import type { SceneAttributeKind, SceneElementTag } from "./scene-elements";
import type { ViewHir, ViewNode } from "./view-hir";

export const visualizerSceneTag = "Visualizer.Scene";

export const visualizerSceneAttributes: ReadonlySet<string> = new Set([
  "backgroundColor",
  "navigation",
  "projection",
  "camera",
  "target",
  "models",
]);

export type SceneVector = readonly [x: number, y: number, z: number];

export type VisualizerSceneOptions = {
  backgroundColor?: string;
  navigation: "none" | "orbit";
  projection: "perspective" | "orthographic";
  /** Where the viewer stands. Absent: far enough back to see everything drawn. */
  camera?: SceneVector;
  /** The point the viewer looks at. Absent: the middle of what is drawn. */
  target?: SceneVector;
};

type Placed = {
  position: SceneVector;
  /** Radians about `x`, `y` and `z`: Euler angles in the order `XYZ`. */
  rotation: SceneVector;
  scale: SceneVector;
};

type Painted = { color: string; opacity: number };

type Keyed = {
  /**
   * The element's `key`, when its code gives one: what tells the same shape
   * in two frames from another shape in its place. A scene draws without
   * it; whatever moves a shape from one frame to the next needs it.
   */
  key?: string;
};

export type SceneNode = Keyed &
  (
    | (Placed & { kind: "group"; children: readonly SceneNode[] })
    | (Placed & Painted & { kind: "box"; size: SceneVector })
    | (Placed & Painted & { kind: "sphere"; radius: number })
    | (Placed &
        Painted & { kind: "cylinder" | "cone"; radius: number; height: number })
    | (Placed & {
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

/** One frame of a 3D visualizer. */
export type VisualizerScene = {
  options: VisualizerSceneOptions;
  nodes: readonly SceneNode[];
};

/** The models a scene declares: where the file of each name is. */
export type SceneModels = ReadonlyMap<string, string>;

const urlScheme = /^([a-z][a-z0-9+.-]*):/iu;
const binaryGltfData =
  /^data:(?:model\/gltf-binary|application\/octet-stream);base64,/iu;

/**
 * Whether a model's file can be read from `url`: an `http(s)` address, a
 * path on the host that serves the editor, or a `data:` URL that holds a
 * binary glTF. Whether a host may be reached is the editor's decision.
 */
export const isSceneModelUrl = (url: string): boolean => {
  if (url.trim() === "") {
    return false;
  }
  const scheme = urlScheme.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) {
    return true;
  }
  return scheme === "data"
    ? binaryGltfData.test(url)
    : scheme === "https" || scheme === "http";
};

type ModelsResult =
  | { ok: true; models: Map<string, string> }
  | { ok: false; span: Span; message: string };

/**
 * Reads the `models` attribute of a scene's root from the code itself: an
 * object literal whose every value is a URL written as a string.
 */
export const readSceneModelsLiteral = (value: HirExpr): ModelsResult => {
  if (value.kind !== "recordLit") {
    return {
      ok: false,
      span: value.span,
      message:
        '`models` lists each model as a name and a URL, as in `{{ Truck: "/models/truck.glb" }}`.',
    };
  }
  const models = new Map<string, string>();
  for (const entry of value.entries) {
    if (entry.value.kind !== "stringLit") {
      return {
        ok: false,
        span: entry.value.span,
        message: `The URL of \`${entry.key}\` must be written out as a string: a model's file cannot depend on a value.`,
      };
    }
    if (!isSceneModelUrl(entry.value.value)) {
      return {
        ok: false,
        span: entry.value.span,
        message: `\`${entry.key}\` needs an http(s) address, a path, or a \`data:\` URL that holds a binary glTF.`,
      };
    }
    models.set(entry.key, entry.value.value);
  }
  return { ok: true, models };
};

/**
 * The models a lowered visualizer declares, read from its code without
 * running it. A model drawn under a name that is not here has no file.
 */
export const sceneModelsOfView = (view: ViewHir): SceneModels => {
  const models = new Map<string, string>();
  const visit = (node: ViewNode): void => {
    switch (node.kind) {
      case "element": {
        // Only a root declares models, and a root is never inside an element.
        const declared =
          node.tag === visualizerSceneTag
            ? node.attributes.find((attribute) => attribute.name === "models")
            : undefined;
        const read = declared ? readSceneModelsLiteral(declared.value) : null;
        if (read?.ok) {
          for (const [name, url] of read.models) {
            models.set(name, url);
          }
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
  return models;
};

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

type OptionsResult =
  | { ok: true; options: VisualizerSceneOptions }
  | { ok: false; attribute: string; message: string };

/**
 * Shared validation for authored literals and computed root properties. A
 * `null` leaves a property unset, and `models` is read from the code
 * (`sceneModelsOfView`), not from a computed value.
 */
export const parseVisualizerSceneOptions = (
  attributes: ReadonlyMap<string, unknown>,
): OptionsResult => {
  const options: VisualizerSceneOptions = {
    navigation: "none",
    projection: "perspective",
  };
  for (const [attribute, value] of attributes) {
    if (!visualizerSceneAttributes.has(attribute)) {
      return {
        ok: false,
        attribute,
        message: `\`${attribute}\` is not a Visualizer.Scene property.`,
      };
    }
    if (value === null || attribute === "models") {
      continue;
    }
    switch (attribute) {
      case "navigation":
        if (value !== "none" && value !== "orbit") {
          return {
            ok: false,
            attribute,
            message: 'Navigation must be "none" or "orbit".',
          };
        }
        options.navigation = value;
        break;
      case "projection":
        if (value !== "perspective" && value !== "orthographic") {
          return {
            ok: false,
            attribute,
            message: 'Projection must be "perspective" or "orthographic".',
          };
        }
        options.projection = value;
        break;
      case "backgroundColor":
        if (typeof value !== "string" || !isSafeViewValue(value)) {
          return {
            ok: false,
            attribute,
            message:
              "Background color must be a colour, with no external resource.",
          };
        }
        options.backgroundColor = value;
        break;
      case "camera":
      case "target": {
        const vector = toVector(value);
        if (!vector) {
          return {
            ok: false,
            attribute,
            message: `\`${attribute}\` takes ${sceneAttributeKindHints.vector}.`,
          };
        }
        options[attribute] = vector;
        break;
      }
    }
  }
  return { ok: true, options };
};

const defaultColor = "#9ca3af";
const labelColor = "#111827";
const origin: SceneVector = [0, 0, 0];
const unit: SceneVector = [1, 1, 1];

/** Reads the attributes of one element, each by the kind the element declares. */
class SceneAttributes {
  constructor(
    private readonly tag: SceneElementTag,
    private readonly values: ReadonlyMap<string, HirValue>,
  ) {
    for (const name of values.keys()) {
      if (sceneAttributeKind(tag, name) === null) {
        throw new Error(`\`${name}\` is not an attribute of \`<${tag}>\`.`);
      }
    }
  }

  private invalid(name: string, kind: SceneAttributeKind): Error {
    return new Error(
      `\`${name}\` of \`<${this.tag}>\` takes ${sceneAttributeKindHints[kind]}.`,
    );
  }

  /** The value of `name`, or `undefined` when it is unset or `null`. */
  private raw(name: string): HirValue | undefined {
    return this.values.get(name) ?? undefined;
  }

  vector(name: string, fallback: SceneVector): SceneVector {
    const value = this.raw(name);
    if (value === undefined) {
      return fallback;
    }
    const vector = toVector(value);
    if (!vector) {
      throw this.invalid(name, "vector");
    }
    return vector;
  }

  size(name: string, fallback: SceneVector): SceneVector {
    const value = this.raw(name);
    if (value === undefined) {
      return fallback;
    }
    if (isFiniteNumber(value)) {
      return [value, value, value];
    }
    const vector = toVector(value);
    if (!vector) {
      throw this.invalid(name, "size");
    }
    return vector;
  }

  number<Fallback extends number | null>(
    name: string,
    fallback: Fallback,
  ): number | Fallback {
    const value = this.raw(name);
    if (value === undefined) {
      return fallback;
    }
    if (!isFiniteNumber(value)) {
      throw this.invalid(name, "number");
    }
    return value;
  }

  color(name: string, fallback: string): string {
    const value = this.raw(name);
    if (value === undefined) {
      return fallback;
    }
    if (typeof value !== "string" || !isSafeViewValue(value)) {
      throw this.invalid(name, "color");
    }
    return value;
  }

  modelName(name: string): string {
    const value = this.raw(name);
    if (typeof value !== "string" || value === "") {
      throw this.invalid(name, "model");
    }
    return value;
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
      color: this.color("color", defaultColor),
      opacity: Math.min(1, Math.max(0, this.number("opacity", 1))),
    };
  }
}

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
      if (child instanceof ViewElementValue || typeof child === "object") {
        throw new Error("A `<label>` holds text, not elements.");
      }
      return String(child);
    })
    .join("");

const readNodes = (children: readonly ViewValue[]): SceneNode[] =>
  children.flatMap((child): SceneNode[] => {
    if (child === null || typeof child === "boolean") {
      return [];
    }
    if (Array.isArray(child)) {
      return readNodes(child as readonly ViewValue[]);
    }
    if (!(child instanceof ViewElementValue)) {
      throw new Error("A scene draws elements. Write text inside a `<label>`.");
    }
    if (child.tag === VIEW_FRAGMENT_TAG) {
      return readNodes(child.children);
    }
    // eslint-disable-next-line no-use-before-define -- mutual recursion
    return [readNode(child)];
  });

/** An element's `key` as text, as React reads one: a UUID is a `bigint` here. */
const readKey = (key: HirValue | undefined): Keyed => {
  switch (typeof key) {
    case "string":
      return { key };
    case "number":
    case "bigint":
      return { key: String(key) };
    default:
      return {};
  }
};

const readNode = (element: ViewElementValue): SceneNode => {
  const { tag } = element;
  if (!isSceneElementTag(tag)) {
    throw new Error(`\`<${tag}>\` cannot be drawn in a Visualizer.Scene.`);
  }
  const attributes = new SceneAttributes(tag, element.attributes);
  const keyed = readKey(element.key);
  if (tag === "label") {
    return {
      ...keyed,
      kind: "label",
      position: attributes.vector("position", origin),
      text: labelText(element.children),
      color: attributes.color("color", labelColor),
      fontSize: attributes.number("fontSize", 12),
    };
  }
  if (tag === "group") {
    return {
      ...keyed,
      kind: "group",
      ...attributes.placed(),
      children: readNodes(element.children),
    };
  }
  if (readNodes(element.children).length > 0) {
    throw new Error(
      `\`<${tag}>\` holds nothing. Put elements that move together in a \`<group>\`.`,
    );
  }
  switch (tag) {
    case "box":
      return {
        ...keyed,
        kind: "box",
        ...attributes.placed(),
        ...attributes.painted(),
        size: attributes.size("size", unit),
      };
    case "sphere":
      return {
        ...keyed,
        kind: "sphere",
        ...attributes.placed(),
        ...attributes.painted(),
        radius: attributes.number("radius", 0.5),
      };
    case "cylinder":
    case "cone":
      return {
        ...keyed,
        kind: tag,
        ...attributes.placed(),
        ...attributes.painted(),
        radius: attributes.number("radius", 0.5),
        height: attributes.number("height", 1),
      };
    case "model":
      return {
        ...keyed,
        kind: "model",
        ...attributes.placed(),
        name: attributes.modelName("name"),
        size: attributes.number("size", null),
      };
  }
};

/**
 * Reads the element a visualizer returned as one frame of a scene.
 *
 * The checker already refused what it could see in the code; values
 * computed at run time are checked here, so only the elements and values of
 * `scene-elements.ts` reach whatever draws the scene. A violation throws.
 */
export const readVisualizerScene = (
  picture: ViewElementValue,
): VisualizerScene => {
  if (picture.tag !== visualizerSceneTag) {
    throw new Error("A scene is a single `<Visualizer.Scene>` element.");
  }
  const parsed = parseVisualizerSceneOptions(picture.attributes);
  if (!parsed.ok) {
    throw new Error(parsed.message);
  }
  return { options: parsed.options, nodes: readNodes(picture.children) };
};
