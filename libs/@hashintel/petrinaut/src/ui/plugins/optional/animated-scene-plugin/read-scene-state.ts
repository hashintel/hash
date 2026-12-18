/**
 * Reads one state of the net as an animated scene draws it: the lowered code
 * evaluated for the state, its nodes split into the ones with a key and the
 * ones without, and each motion attribute read for the transitions that
 * fired.
 */
import {
  interpretViewHir,
  parseVisualizerSceneOptions,
  readSceneNodes,
  ViewElementValue,
} from "@hashintel/petrinaut-core";

import {
  animatedSceneTag,
  eases,
  motionAttributes,
  motionFields,
} from "./language";
import { holderOf, poseOf, sceneHolder } from "./pose";

import type { ColorReader, Holder, Pose } from "./pose";
import type {
  KeyedNode,
  Passage,
  SceneKey,
  SceneState,
  Timing,
} from "./scene-motion";
import type {
  HirValue,
  SceneNode,
  ViewHir,
  ViewProps,
} from "@hashintel/petrinaut-core";

/** The timing of a change the code says nothing about. */
export const defaultTiming: Timing = {
  duration: 0.6,
  delay: 0,
  ease: "inOut",
  arc: 0,
};

/** The value of a motion attribute, or of one transition under its `on`. */
type Fields = Readonly<Record<string, HirValue>>;

const isFields = (value: HirValue | undefined): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The fields of a motion attribute for the transitions that fired: the ones
 * under the first of them that `on` names take the place of the ones
 * outside. `null` when the attribute is not written.
 */
const fieldsFor = (
  value: HirValue | undefined,
  fired: readonly string[],
): Fields | null => {
  if (!isFields(value)) {
    return null;
  }
  const { on, ...fields } = value;
  if (isFields(on)) {
    for (const transition of fired) {
      const override = Object.hasOwn(on, transition)
        ? on[transition]
        : undefined;
      if (isFields(override)) {
        return { ...fields, ...override };
      }
    }
  }
  return fields;
};

const secondsOr = (value: HirValue | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;

const timingOf = (fields: Fields | null): Timing => ({
  duration: secondsOr(fields?.duration, defaultTiming.duration),
  delay: secondsOr(fields?.delay, defaultTiming.delay),
  ease: eases.find((ease) => ease === fields?.ease) ?? defaultTiming.ease,
  arc:
    typeof fields?.arc === "number" && Number.isFinite(fields.arc)
      ? fields.arc
      : defaultTiming.arc,
});

const isSceneKey = (key: HirValue | undefined): key is SceneKey =>
  typeof key === "string" || typeof key === "number" || typeof key === "bigint";

/** What reading a state gives. */
export type SceneReading = {
  state: SceneState;
  /** Keys that more than one element has. Only the first element of each moves. */
  duplicateKeys: readonly SceneKey[];
};

/**
 * Reads the state `props` holds, produced by the firing of `fired`.
 *
 * Throws when the code computes a value its element cannot take: the
 * message says which, as it does for a 3D scene.
 */
export const readSceneState = (
  view: ViewHir,
  props: ViewProps,
  fired: readonly string[],
  readColor: ColorReader,
): SceneReading => {
  const picture = interpretViewHir(view, props);
  if (
    !(picture instanceof ViewElementValue) ||
    picture.tag !== animatedSceneTag
  ) {
    throw new Error(
      `An animated scene is a single \`<${animatedSceneTag}>\` element.`,
    );
  }
  const options = parseVisualizerSceneOptions(picture.attributes);
  if (!options.ok) {
    throw new Error(options.message);
  }

  const elements = new Map<SceneNode, ViewElementValue>();
  const nodes = readSceneNodes(picture.children, {
    extraAttributes: motionAttributes,
    onNode: (node, element) => elements.set(node, element),
  });

  const keyedNode = (
    key: SceneKey,
    node: SceneNode,
    element: ViewElementValue,
    holder: Holder,
  ): KeyedNode => {
    const pose = poseOf(node, holder, readColor);
    /** The pose the element has with `fields` in place of its own attributes. */
    const poseWith = (fields: Fields): Pose => {
      const stated = Object.entries(fields).filter(
        ([name]) => !motionFields.has(name),
      );
      if (stated.length === 0) {
        return pose;
      }
      const [posed] = readSceneNodes(
        [
          new ViewElementValue(
            element.tag,
            new Map([...element.attributes, ...stated]),
            undefined,
            [],
          ),
        ],
        { extraAttributes: motionAttributes },
      );
      return posed ? poseOf(posed, holder, readColor) : pose;
    };
    const passage = (
      name: "enter" | "exit",
      firedThen: readonly string[],
    ): Passage | null => {
      const fields = fieldsFor(element.attributes.get(name), firedThen);
      return fields
        ? { pose: poseWith(fields), timing: timingOf(fields) }
        : null;
    };
    return {
      key,
      node,
      pose,
      move: timingOf(fieldsFor(element.attributes.get("move"), fired)),
      enter: passage("enter", fired),
      exit: (firedThen) => passage("exit", firedThen),
    };
  };

  const keyed: KeyedNode[] = [];
  const seen = new Set<SceneKey>();
  const duplicateKeys = new Set<SceneKey>();

  /** The nodes of `held` that have no key. The others are added to `keyed`. */
  const fixedAmong = (
    held: readonly SceneNode[],
    holder: Holder,
  ): SceneNode[] =>
    held.flatMap((node) => {
      const own: SceneNode =
        node.kind === "group"
          ? {
              ...node,
              children: fixedAmong(node.children, holderOf(holder, node)),
            }
          : node;
      const element = elements.get(node);
      const key = element?.key;
      if (!element || !isSceneKey(key)) {
        return [own];
      }
      if (seen.has(key)) {
        duplicateKeys.add(key);
        return [own];
      }
      seen.add(key);
      keyed.push(keyedNode(key, own, element, holder));
      return [];
    });

  const fixed = fixedAmong(nodes, sceneHolder);
  return {
    state: { options: options.options, fixed, keyed },
    duplicateKeys: [...duplicateKeys],
  };
};
