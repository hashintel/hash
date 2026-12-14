/**
 * What a 3D scene may hold: the elements a `Visualizer.Scene` draws and the
 * attributes each one takes, with the kind of value an attribute holds.
 *
 * The sets are allowlists, as the SVG ones in `view-elements.ts` are. No
 * attribute of an element names a URL: a scene loads one kind of resource,
 * the model files its root declares (`visualizer-scene.ts`), and an element
 * refers to one of those by name.
 */

/** The kind of value a scene attribute holds. */
export type SceneAttributeKind =
  /** Three numbers: a position, or a rotation in radians about each axis. */
  | "vector"
  /** One number for every axis, or three numbers. */
  | "size"
  | "number"
  | "color"
  /** The name of a model the scene's root declares. */
  | "model";

const placed = {
  position: "vector",
  rotation: "vector",
  scale: "size",
} as const;

const painted = {
  color: "color",
  opacity: "number",
} as const;

/**
 * The attributes of each scene element. Shapes are centred on their
 * position; `y` points up; lengths are in units of the scene's choosing.
 */
export const SCENE_ELEMENT_ATTRIBUTES = {
  /** Moves, turns and scales everything inside it together. */
  group: placed,
  box: { ...placed, ...painted, size: "size" },
  sphere: { ...placed, ...painted, radius: "number" },
  /** Upright: its axis is `y`. */
  cylinder: { ...placed, ...painted, radius: "number", height: "number" },
  /** Upright, the point at the top. */
  cone: { ...placed, ...painted, radius: "number", height: "number" },
  /**
   * A model the root declares. With `size`, it is scaled so that its longest
   * side has that length and stood on its position; without, it keeps the
   * units and the origin of its file.
   */
  model: { ...placed, name: "model", size: "number" },
  /** Text that faces the viewer, written as the element's children. */
  label: { position: "vector", color: "color", fontSize: "number" },
} as const satisfies Record<
  string,
  Readonly<Record<string, SceneAttributeKind>>
>;

export type SceneElementTag = keyof typeof SCENE_ELEMENT_ATTRIBUTES;

export const SCENE_ELEMENT_TAGS: ReadonlySet<string> = new Set(
  Object.keys(SCENE_ELEMENT_ATTRIBUTES),
);

export const isSceneElementTag = (tag: string): tag is SceneElementTag =>
  SCENE_ELEMENT_TAGS.has(tag);

const attributeNames = new Map<string, ReadonlySet<string>>(
  Object.entries(SCENE_ELEMENT_ATTRIBUTES).map(([tag, attributes]) => [
    tag,
    new Set(Object.keys(attributes)),
  ]),
);
const noAttributes: ReadonlySet<string> = new Set();

/** The names of the attributes `<tag>` takes. */
export const sceneAttributeNames = (
  tag: SceneElementTag,
): ReadonlySet<string> => attributeNames.get(tag) ?? noAttributes;

/** The kind of value `attribute` of `<tag>` holds, or `null` when the element has no such attribute. */
export const sceneAttributeKind = (
  tag: SceneElementTag,
  attribute: string,
): SceneAttributeKind | null => {
  const attributes: Readonly<Record<string, SceneAttributeKind>> =
    SCENE_ELEMENT_ATTRIBUTES[tag];
  return Object.hasOwn(attributes, attribute)
    ? (attributes[attribute] ?? null)
    : null;
};

/** How a value of each kind is written, for messages. */
export const sceneAttributeKindHints: Record<SceneAttributeKind, string> = {
  vector: "three numbers, as in `[0, 1, 0]`",
  size: "a number, or three numbers as in `[1, 2, 1]`",
  number: "a number",
  color: 'a colour, as in `"#2563eb"`',
  model: "the name of a model declared in `models` on `Visualizer.Scene`",
};
