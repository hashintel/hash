/**
 * The language of an animated scene: a root, the solids, models and labels it
 * draws, and on each of them three attributes that say how it moves.
 *
 * ```
 * <Visualizer.Scene camera target ...>     the root, with the options of the view
 *   cameras={{ Name: { camera, target, projection, hide: { layer: true }, maxSpeed: { Place: 0.01 } } }}
 *                                          other views the person picks by name; through one, play
 *                                          goes no faster than `maxSpeed` while its place holds a token
 *   <box key={part.id} layer ... />      `key` makes it the same thing in the next state; a camera can hide a `layer`
 *     move={{ duration, delay, ease, arc, on }}       how it gets from where it was to where it is
 *     enter={{ position, opacity, ..., duration }}    where a new one comes from
 *     exit={{ position, opacity, ..., duration }}     where one that is gone goes to
 * ```
 *
 * `on` names transitions of the net: `on={{ Paint: { duration: 1 } }}` takes
 * the fields under `Paint` in place of the ones outside when `Paint` fired.
 */
import type {
  ViewAttributeKind,
  ViewLanguage,
  ViewLanguageElement,
} from "@hashintel/petrinaut-core";

export const animatedSceneTag = "Visualizer.Scene";
export const legacySceneTag = "Animated.Scene";

export const isSceneRoot = (tag: string) =>
  tag === animatedSceneTag || tag === legacySceneTag;

export const motionAttributes: ReadonlySet<string> = new Set([
  "move",
  "enter",
  "exit",
]);

/** How the progress of a change runs over its duration. */
export const eases = ["linear", "in", "out", "inOut"] as const;
export type Ease = (typeof eases)[number];

type Fields = Readonly<Record<string, ViewAttributeKind>>;

const placed = {
  position: "vector",
  rotation: "vector",
  scale: "size",
} as const;
const painted = { color: "color", opacity: "number" } as const;
/** Text shown while the pointer is over the element, or over what a group holds. */
const hoverable = { tooltip: "text" } as const;
/** The layer of the element, or of what a group holds, which a camera can hide. */
const layered = { layer: "text" } as const;

/**
 * What a scene draws, and the attributes of each. Shapes are centred on
 * their position, `y` points up, and a cylinder and a cone stand upright.
 */
const elementAttributes: Readonly<Record<string, Fields>> = {
  /** Moves, turns and scales everything inside it together. */
  group: { ...placed, ...hoverable },
  box: { ...placed, ...painted, ...hoverable, size: "size" },
  sphere: { ...placed, ...painted, ...hoverable, radius: "number" },
  cylinder: {
    ...placed,
    ...painted,
    ...hoverable,
    radius: "number",
    height: "number",
  },
  cone: {
    ...placed,
    ...painted,
    ...hoverable,
    radius: "number",
    height: "number",
  },
  /**
   * A model the root declares, by `name`. With `size`, it is scaled so that
   * its longest side has that length and stood on its position; without, it
   * keeps the units and the origin of its file.
   */
  model: { ...placed, ...hoverable, name: "text", size: "number" },
  /** Text that faces the viewer, written as the element's children. */
  label: { position: "vector", color: "color", fontSize: "number" },
};

/** A view of the scene, on the root and on each named camera. */
const viewFields = {
  projection: { oneOf: ["perspective", "orthographic"] },
  camera: "vector",
  target: "vector",
} as const satisfies Fields;

const timingFields = {
  duration: "number",
  delay: "number",
  ease: { oneOf: eases },
  arc: "number",
} as const satisfies Fields;

/** The fields of a motion attribute that are no attribute of the element. */
export const motionFields: ReadonlySet<string> = new Set([
  ...Object.keys(timingFields),
  "on",
]);

/** An object of `fields`, and of the same again under each transition that can fire. */
const perTransition = (
  fields: Fields,
  transitions: readonly string[],
): ViewAttributeKind => ({
  record: {
    ...fields,
    on: {
      record: Object.fromEntries(
        transitions.map((name) => [name, { record: fields }]),
      ),
    },
  },
});

/**
 * The attributes of an element that a pose can state: the ones that hold a
 * number, a vector or a colour. The name of a model and a tooltip are none.
 */
const poseFields = (attributes: Fields): Fields =>
  Object.fromEntries(
    Object.entries(attributes).filter(([, kind]) => kind !== "text"),
  );

/** What the elements of a scene hold. The others hold nothing. */
const holds: Readonly<Record<string, ViewLanguageElement["children"]>> = {
  group: "elements",
  label: "text",
};

/**
 * The language of the animated scenes of a net. It depends on the net for
 * the names `on` takes, its transitions, and those a camera's `maxSpeed`
 * takes, its places.
 */
export const animatedSceneLanguage = (
  {
    transitions,
    places,
  }: {
    transitions: readonly string[];
    places: readonly { readonly name: string }[];
  },
  root: typeof animatedSceneTag | typeof legacySceneTag = animatedSceneTag,
): ViewLanguage => {
  const move = perTransition(timingFields, transitions);
  const elements = Object.entries(elementAttributes).map(
    ([tag, attributes]): [string, ViewLanguageElement] => {
      const pose = perTransition(
        { ...poseFields(attributes), ...timingFields },
        transitions,
      );
      return [
        tag,
        {
          attributes: {
            ...attributes,
            ...layered,
            move,
            enter: pose,
            exit: pose,
          },
          children: holds[tag],
        },
      ];
    },
  );

  return {
    root,
    elements: {
      [root]: {
        attributes: {
          backgroundColor: "color",
          navigation: { oneOf: ["none", "orbit"] },
          ...viewFields,
          cameras: {
            map: {
              record: {
                ...viewFields,
                hide: { map: "boolean" },
                maxSpeed: {
                  record: Object.fromEntries(
                    places.map(({ name }) => [name, "number"]),
                  ),
                },
              },
            },
          },
          models: { map: "text" },
        },
        children: "elements",
      },
      ...Object.fromEntries(elements),
    },
  };
};
