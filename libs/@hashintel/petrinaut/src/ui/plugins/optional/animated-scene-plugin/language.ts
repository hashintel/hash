/**
 * The language of an animated scene: the elements of a 3D scene under a root
 * of its own, each with three more attributes that say how it moves.
 *
 * ```
 * <Animated.Scene camera target ...>     the root, with the options of a 3D scene
 *   <box key={part.id} ... />            `key` makes it the same thing in the next state
 *     move={{ duration, delay, ease, arc, on }}       how it gets from where it was to where it is
 *     enter={{ position, opacity, ..., duration }}    where a new one comes from
 *     exit={{ position, opacity, ..., duration }}     where one that is gone goes to
 * ```
 *
 * `on` names transitions of the net: `on={{ Paint: { duration: 1 } }}` takes
 * the fields under `Paint` in place of the ones outside when `Paint` fired.
 */
import { SCENE_ELEMENT_ATTRIBUTES } from "@hashintel/petrinaut-core";

import type {
  SceneAttributeKind,
  ViewAttributeKind,
  ViewLanguage,
  ViewLanguageElement,
} from "@hashintel/petrinaut-core";

/** The root of an animated scene, as the code writes it. */
export const animatedSceneTag = "Animated.Scene";

/** The attributes that say how an element moves, which no 3D scene has. */
export const motionAttributes: ReadonlySet<string> = new Set([
  "move",
  "enter",
  "exit",
]);

/** How the progress of a change runs over its duration. */
export const eases = ["linear", "in", "out", "inOut"] as const;
export type Ease = (typeof eases)[number];

type Fields = Readonly<Record<string, ViewAttributeKind>>;

/** How long a change takes and how it runs. */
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
 * number, a vector or a colour. The name of a model is none of them.
 */
const poseFields = (attributes: Readonly<Record<string, SceneAttributeKind>>) =>
  Object.fromEntries(
    Object.entries(attributes).filter(([, kind]) => kind !== "model"),
  );

/** What the elements of a scene hold. The others hold nothing. */
const holds: Readonly<Record<string, ViewLanguageElement["children"]>> = {
  group: "elements",
  label: "text",
};

/**
 * The language of the animated scenes of a net. It depends on the net for
 * one thing: the names `on` takes are the net's transitions.
 */
export const animatedSceneLanguage = (
  transitions: readonly string[],
): ViewLanguage => {
  const move = perTransition(timingFields, transitions);
  const elements = Object.entries(SCENE_ELEMENT_ATTRIBUTES).map(
    ([tag, attributes]): [string, ViewLanguageElement] => {
      const pose = perTransition(
        { ...poseFields(attributes), ...timingFields },
        transitions,
      );
      return [
        tag,
        {
          attributes: { ...attributes, move, enter: pose, exit: pose },
          children: holds[tag],
        },
      ];
    },
  );

  return {
    root: animatedSceneTag,
    elements: {
      [animatedSceneTag]: {
        attributes: {
          backgroundColor: "color",
          navigation: { oneOf: ["none", "orbit"] },
          projection: { oneOf: ["perspective", "orthographic"] },
          camera: "vector",
          target: "vector",
          models: { map: "text" },
        },
        children: "elements",
      },
      ...Object.fromEntries(elements),
    },
  };
};

/** The code a new animated scene starts with. It draws no place, so it reads in any net. */
export const animatedSceneTemplate = `// An element with a \`key\` is the same thing from one state to the next: it
// moves from where it was to where it is. Draw the tokens of a place by an
// attribute that stays theirs, and they travel when a transition moves them:
//
//   {places.Queue.tokens.map((part, index) => (
//     <box
//       key={part.id}
//       position={[index, 0.5, 0]}
//       move={{ duration: 0.6, arc: 1 }}
//       enter={{ position: [-4, 0.5, 0], opacity: 0 }}
//       exit={{ scale: 0 }}
//     />
//   ))}

return (
  <Animated.Scene camera={[6, 5, 8]} target={[0, 0.5, 0]} navigation="orbit">
    <box position={[0, -0.05, 0]} size={[8, 0.1, 4]} color="#e2e8f0" />
    <box key="marker" position={[0, 0.5, 0]} size={1} color="#2563eb" />
  </Animated.Scene>
);
`;
