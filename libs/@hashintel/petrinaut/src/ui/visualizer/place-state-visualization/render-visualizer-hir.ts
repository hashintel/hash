import { createElement, Fragment, type ReactNode } from "react";

import {
  interpretViewHir,
  isSafeViewValue,
  VIEW_ELEMENT_ATTRIBUTES,
  VIEW_ELEMENT_TAGS,
  VIEW_FRAGMENT_TAG,
  VIEW_LEGACY_STYLE_PROPERTIES,
  VIEW_STYLE_PROPERTIES,
  ViewElementValue,
  visualizerSceneTag,
  visualizerSvgTag,
  parseVisualizerSvgOptions,
  readVisualizerScene,
  sceneModelsOfView,
  type HirValue,
  type SceneModels,
  type ViewHir,
  type ViewPlaces,
  type ViewValue,
} from "@hashintel/petrinaut-core";

import { VisualizerSceneView } from "./render-visualizer-hir/visualizer-scene";
import { VisualizerSvg } from "./render-visualizer-hir/visualizer-svg";

export type VisualizerSize = { width: number; height: number };

type VisualizerTokens = readonly Readonly<
  Record<string, number | boolean | bigint | string>
>[];

/** What a visualizer draws: the tokens of a place, or the places of a net. */
export type VisualizerSubject =
  | { tokens: VisualizerTokens }
  | { places: ViewPlaces };

type VisualizerParameters = Readonly<Record<string, number | boolean>>;

const isRecord = (
  value: HirValue,
): value is { readonly [key: string]: HirValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const unsafeValue = (name: string): Error =>
  new Error(
    `\`${name}\` contains unsupported CSS or an external resource. Use supported styling functions and unquoted local references such as \`url(#id)\`.`,
  );

const toStyle = (
  value: HirValue,
  root: boolean,
): Record<string, string | number> | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const style: Record<string, string | number> = {};
  for (const [property, raw] of Object.entries(value)) {
    const legacy = VIEW_LEGACY_STYLE_PROPERTIES.has(property);
    if (root && legacy) continue;
    if (!legacy && !VIEW_STYLE_PROPERTIES.has(property)) {
      throw new Error(
        `\`${property}\` is not a style property a visualizer can set.`,
      );
    }
    if (typeof raw === "string") {
      if (!isSafeViewValue(raw)) {
        throw unsafeValue(property);
      }
      style[property] = raw;
    } else if (typeof raw === "number") {
      style[property] = raw;
    } else if (typeof raw === "bigint") {
      style[property] = String(raw);
    }
  }
  return style;
};

const toAttributeValue = (
  name: string,
  raw: HirValue,
  root: boolean,
): string | number | boolean | Record<string, string | number> | undefined => {
  if (name === "style") {
    return toStyle(raw, root);
  }
  switch (typeof raw) {
    case "string":
      if (!isSafeViewValue(raw)) {
        throw unsafeValue(name);
      }
      return raw;
    case "number":
    case "boolean":
      return raw;
    case "bigint":
      return String(raw);
    default:
      // `null` and anything structural leave the attribute unset.
      return undefined;
  }
};

const elementProps = (
  element: ViewElementValue,
  root = false,
): Record<string, unknown> => {
  const props: Record<string, unknown> = {};
  for (const [name, raw] of element.attributes) {
    if (!VIEW_ELEMENT_ATTRIBUTES.has(name)) {
      throw new Error(`\`${name}\` is not an attribute a visualizer can set.`);
    }
    const value = toAttributeValue(name, raw, root);
    if (value !== undefined) {
      props[name] = value;
    }
  }
  const { key } = element;
  if (typeof key === "string" || typeof key === "number") {
    props.key = key;
  } else if (typeof key === "bigint") {
    props.key = String(key);
  }
  return props;
};

const elementToReactNode = (element: ViewElementValue): ReactNode => {
  const { tag } = element;
  if (tag !== VIEW_FRAGMENT_TAG && !VIEW_ELEMENT_TAGS.has(tag)) {
    throw new Error(`\`<${tag}>\` cannot be drawn by a visualizer.`);
  }
  return createElement(
    tag === VIEW_FRAGMENT_TAG ? Fragment : tag,
    elementProps(element),
    ...element.children.map((child) =>
      // eslint-disable-next-line no-use-before-define -- mutual recursion
      toReactNode(child),
    ),
  );
};

const toReactNode = (value: ViewValue): ReactNode => {
  if (value === null || typeof value === "boolean") {
    return null;
  }
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return (value as readonly ViewValue[]).map((child) => toReactNode(child));
  }
  if (value instanceof ViewElementValue) {
    return elementToReactNode(value);
  }
  return null;
};

const declaredModels = new WeakMap<ViewHir, SceneModels>();

/**
 * The models a view declares, read once from its code: the same table for
 * every frame, so a scene asks for its files once.
 */
const modelsOf = (view: ViewHir): SceneModels => {
  let models = declaredModels.get(view);
  if (!models) {
    models = sceneModelsOfView(view);
    declaredModels.set(view, models);
  }
  return models;
};

/**
 * Draws one frame of a lowered visualizer: interprets the view over what it
 * draws, a place's tokens or a net's places, and the net's parameters, then
 * turns the element values into React elements, or into the scene a
 * `<Visualizer.Scene>` describes.
 *
 * The lowering already restricted the picture to the allowlisted elements,
 * attributes and style properties, and the checker refused literal remote
 * URLs; values computed at run time are checked here again, so nothing
 * outside those sets reaches the DOM. A violation throws, which the
 * surrounding error boundary shows as a runtime error.
 */
export const renderVisualizerHir = (
  view: ViewHir,
  subject: VisualizerSubject,
  parameters: VisualizerParameters,
  size: VisualizerSize,
): ReactNode => {
  const picture = interpretViewHir(view, { ...subject, parameters, ...size });
  if (
    picture instanceof ViewElementValue &&
    picture.tag === visualizerSceneTag
  ) {
    return createElement(VisualizerSceneView, {
      scene: readVisualizerScene(picture),
      models: modelsOf(view),
      size,
    });
  }
  if (
    !(picture instanceof ViewElementValue) ||
    (picture.tag !== visualizerSvgTag && picture.tag !== "svg")
  ) {
    throw new Error(
      "A visualizer must return a single `<Visualizer.Svg>…</Visualizer.Svg>` or `<Visualizer.Scene>…</Visualizer.Scene>` element.",
    );
  }
  const legacyProps =
    picture.tag === "svg" ? elementProps(picture, true) : undefined;
  const parsed = parseVisualizerSvgOptions(
    legacyProps
      ? new Map(
          Object.entries(legacyProps).filter(([name]) => name === "viewBox"),
        )
      : picture.attributes,
  );
  if (!parsed.ok) throw new Error(parsed.message);
  return createElement(
    VisualizerSvg,
    {
      key: parsed.options.navigation,
      options: parsed.options,
      size,
      legacyProps,
    },
    ...picture.children.map(toReactNode),
  );
};
