/**
 * Checks a lowered visualizer against its place or its net: the elements, attributes
 * and style properties it draws are in the allowlists, their values are
 * text-like, literal values load no resource, and the picture itself
 * is an element. Every expression is typed by the expression HIR's checker
 * under the `visualizer` surface, with the props and callback parameters
 * bound as the view tree introduces them.
 *
 * A picture is an SVG drawing or a 3D scene, by its root. Each has its own
 * elements, and an element of one is reported inside the other. A scene's
 * attributes hold numbers and triples where SVG's hold text, so they are
 * typed by the kind each one declares (`scene-elements.ts`).
 */
import {
  formatHirType,
  HIR_TYPE_INT,
  HIR_TYPE_REAL,
  HIR_TYPE_UNKNOWN,
} from "../hir/hir";
import {
  createHirExpressionChecker,
  hirPlacesStateType,
  hirTokenRecordType,
  hirTypeOfAttribute,
  isTextualHirType,
} from "../hir/typecheck";
import {
  isSceneElementTag,
  SCENE_ELEMENT_TAGS,
  sceneAttributeKind,
  sceneAttributeKindHints,
} from "./scene-elements";
import {
  isSafeViewValue,
  VIEW_ELEMENT_ATTRIBUTES,
  VIEW_ELEMENT_TAGS,
  VIEW_LEGACY_STYLE_PROPERTIES,
  VIEW_STYLE_PROPERTIES,
} from "./view-elements";
import { VIEW_FRAGMENT_TAG } from "./view-hir";
import {
  parseVisualizerSceneOptions,
  readSceneModelsLiteral,
  visualizerSceneAttributes,
  visualizerSceneTag,
} from "./visualizer-scene";
import {
  visualizerSvgTag,
  visualizerSvgAttributes,
  parseVisualizerSvgOptions,
} from "./visualizer-svg";

import type { HirDiagnostic, HirExpr, HirType } from "../hir/hir";
import type { HirVisualizerContext } from "../hir/surface-context";
import type { HirExpressionChecker } from "../hir/typecheck";
import type { SceneAttributeKind } from "./scene-elements";
import type { ViewElement, ViewHir, ViewNode } from "./view-hir";
import type { SceneModels } from "./visualizer-scene";

type Env = ReadonlyMap<string, HirType>;

/**
 * Where a node sits: at the top, where the root goes; inside an SVG
 * drawing; inside a 3D scene, whose root may have declared models; or in
 * the text of a scene's label.
 */
type Within =
  | { kind: "root" }
  | { kind: "svg" }
  | {
      kind: "scene";
      /** The models the root declares, or `null` where they cannot be read. */
      models: SceneModels | null;
    }
  | { kind: "label" };

const withinSvg: Within = { kind: "svg" };
const withinLabel: Within = { kind: "label" };

const sceneTextMessage =
  "A scene draws elements. Write text inside a `<label>`.";

const isNumericOrUnknown = (type: HirType): boolean =>
  type.kind === "real" || type.kind === "int" || type.kind === "unknown";

const isVectorType = (type: HirType): boolean =>
  type.kind === "array" &&
  isNumericOrUnknown(type.element) &&
  (type.length === undefined || type.length === 3);

/** Whether a value of `type` can be what a scene attribute of `kind` holds. */
export const fitsSceneAttribute = (
  kind: SceneAttributeKind,
  type: HirType,
): boolean => {
  if (type.kind === "unknown" || type.kind === "null") {
    return true;
  }
  switch (kind) {
    case "number":
      return isNumericOrUnknown(type);
    case "vector":
      return isVectorType(type);
    case "size":
      return isNumericOrUnknown(type) || isVectorType(type);
    case "color":
    case "model":
      return type.kind === "string";
  }
};

/**
 * The component's props: what it draws, parameters, and viewport dimensions.
 * A place's visualizer draws `tokens`. An uncoloured place carries black
 * tokens with no attributes: its visualizer counts them and draws one mark
 * per token, so what a token holds stays unknown. A net's visualizer draws
 * `places`, each place of the net with its count and its tokens.
 */
export function visualizerPropsType(context: HirVisualizerContext): HirType {
  return {
    kind: "record",
    fields: [
      { name: "width", type: HIR_TYPE_REAL },
      { name: "height", type: HIR_TYPE_REAL },
      context.subject === "net"
        ? { name: "places", type: hirPlacesStateType(context.places) }
        : {
            name: "tokens",
            type: {
              kind: "array",
              element: context.elements
                ? hirTokenRecordType(context.elements)
                : HIR_TYPE_UNKNOWN,
            },
          },
      {
        name: "parameters",
        type: {
          kind: "record",
          fields: context.parameters.map((parameter) => ({
            name: parameter.name,
            type: hirTypeOfAttribute(parameter),
          })),
        },
      },
    ],
  };
}

/** What `{…}` may write: text-like scalars, nothing, and arrays of those
 * (`tokens.map((token) => token.name)`). Records are not drawable. */
export function isWritableViewType(type: HirType): boolean {
  if (type.kind === "array") {
    return isWritableViewType(type.element);
  }
  return type.kind === "null" || isTextualHirType(type);
}

class ViewChecker {
  constructor(private readonly expressions: HirExpressionChecker) {}

  check(node: ViewNode, env: Env, within: Within = { kind: "root" }): void {
    switch (node.kind) {
      case "element":
        this.checkElement(node, env, within);
        return;
      case "text":
        if (within.kind === "scene") {
          this.expressions.report(
            node.span,
            "hir:element-child",
            sceneTextMessage,
          );
        }
        return;
      case "empty":
        return;
      case "expr": {
        const type = this.expressions.infer(node.expr, env);
        if (within.kind === "scene") {
          this.expressions.report(
            node.span,
            "hir:element-child",
            sceneTextMessage,
          );
        } else if (!isWritableViewType(type)) {
          this.expressions.report(
            node.span,
            "hir:element-child",
            `An element can contain text, numbers and elements, not ${formatHirType(type)}.`,
          );
        }
        // Children are written as text, never read as CSS, so a literal
        // child may say anything.
        return;
      }
      case "cond":
        // Conditions are judged by truthiness, as JavaScript does: the
        // expression checker admits any type on the visualizer surface.
        this.expressions.infer(node.condition, env);
        this.check(node.thenBranch, env, within);
        this.check(node.elseBranch, env, within);
        return;
      case "and":
        this.expressions.infer(node.condition, env);
        this.check(node.body, env, within);
        return;
      case "map": {
        const targetType = this.expressions.infer(node.target, env);
        let itemType: HirType = HIR_TYPE_UNKNOWN;
        if (targetType.kind === "array") {
          itemType = targetType.element;
        } else if (targetType.kind !== "unknown") {
          this.expressions.report(
            node.target.span,
            "hir:invalid-map",
            `\`.map(...)\` is only available on arrays, not ${formatHirType(targetType)}.`,
          );
        }
        const scoped = new Map(env);
        scoped.set(node.param.name, itemType);
        if (node.indexParam) {
          scoped.set(node.indexParam.name, HIR_TYPE_INT);
        }
        this.check(node.body, scoped, within);
        return;
      }
      case "let": {
        const scoped = new Map(env);
        for (const binding of node.bindings) {
          scoped.set(
            binding.name,
            this.expressions.infer(binding.value, scoped),
          );
        }
        this.check(node.body, scoped, within);
      }
    }
  }

  /**
   * An element may only use the allowlisted tags, attributes and style
   * properties, and a literal value may not load a resource. The
   * lowering already refused names outside the sets; this check guards
   * trees built elsewhere, and types the values. Dynamic values are checked
   * again by the renderer.
   */
  private checkElement(node: ViewElement, env: Env, within: Within): void {
    if (node.tag === visualizerSceneTag) {
      this.checkSceneRoot(node, env, within);
      return;
    }
    if (within.kind === "scene" || within.kind === "label") {
      this.checkSceneElement(node, env, within);
      return;
    }
    if (isSceneElementTag(node.tag)) {
      this.expressions.report(
        node.tagSpan,
        "hir:unknown-element",
        `\`<${node.tag}>\` is a 3D element. Draw it inside a \`<Visualizer.Scene>\`.`,
      );
      return;
    }
    const isSvg = node.tag === visualizerSvgTag;
    if (isSvg && within.kind !== "root") {
      this.expressions.report(
        node.tagSpan,
        "hir:visualizer-return",
        "Visualizer.Svg can only be the root, not a child.",
      );
    }
    if (isSvg) {
      const literals = new Map(
        node.attributes.flatMap((attribute) =>
          attribute.value.kind === "stringLit"
            ? [[attribute.name, attribute.value.value]]
            : [],
        ),
      );
      const parsed = parseVisualizerSvgOptions(literals);
      if (!parsed.ok) {
        this.expressions.report(
          node.attributes.find(
            (attribute) => attribute.name === parsed.attribute,
          )?.value.span ?? node.span,
          "hir:element-attribute-value",
          parsed.message,
        );
      } else if (
        node.attributes.some((attribute) => attribute.name === "origin") &&
        node.attributes.some((attribute) => attribute.name === "viewBox")
      ) {
        this.expressions.report(
          node.span,
          "hir:element-attribute-value",
          "Use either origin or viewBox to define the coordinates.",
        );
      }
    }
    const allowedAttributes = isSvg
      ? visualizerSvgAttributes
      : VIEW_ELEMENT_ATTRIBUTES;
    if (
      !isSvg &&
      node.tag !== VIEW_FRAGMENT_TAG &&
      !VIEW_ELEMENT_TAGS.has(node.tag)
    ) {
      this.expressions.report(
        node.tagSpan,
        "hir:unknown-element",
        `\`<${node.tag}>\` cannot be drawn by a visualizer. Images, links, scripts and embedded content are not available.`,
      );
    }
    for (const attribute of node.attributes) {
      if (!allowedAttributes.has(attribute.name)) {
        this.expressions.report(
          attribute.nameSpan,
          "hir:unknown-element-attribute",
          /^on[A-Z]/u.test(attribute.name)
            ? `\`${attribute.name}\` is an event handler; a visualizer cannot react to events.`
            : `\`${attribute.name}\` is not an attribute a visualizer can set.`,
        );
      }
      const valueType = this.expressions.infer(attribute.value, env);
      if (
        isSvg &&
        valueType.kind !== "string" &&
        valueType.kind !== "unknown"
      ) {
        this.expressions.report(
          attribute.value.span,
          "hir:element-attribute-value",
          `\`${attribute.name}\` must be a string.`,
        );
      } else if (attribute.name === "style") {
        this.checkStyle(attribute.value, valueType);
      } else if (valueType.kind !== "null" && !isTextualHirType(valueType)) {
        this.expressions.report(
          attribute.value.span,
          "hir:element-attribute-value",
          `\`${attribute.name}\` takes a number, string or boolean, got ${formatHirType(valueType)}.`,
        );
      } else {
        this.checkLiteralValue(attribute.value);
      }
    }
    this.checkKey(node, env);
    for (const child of node.children) {
      this.check(child, env, withinSvg);
    }
  }

  private checkKey(node: ViewElement, env: Env): void {
    if (!node.key) {
      return;
    }
    const keyType = this.expressions.infer(node.key, env);
    if (!isTextualHirType(keyType)) {
      this.expressions.report(
        node.key.span,
        "hir:element-attribute-value",
        `\`key\` takes a number or string, got ${formatHirType(keyType)}.`,
      );
    }
  }

  /**
   * `<Visualizer.Scene>`: the root of a 3D picture. Its options are typed
   * and, where they are literals, validated; `models` is read from the code,
   * so the elements inside can be checked against the names it declares.
   */
  private checkSceneRoot(node: ViewElement, env: Env, within: Within): void {
    if (within.kind !== "root") {
      this.expressions.report(
        node.tagSpan,
        "hir:visualizer-return",
        "Visualizer.Scene can only be the root, not a child.",
      );
    }
    let models: SceneModels | null = new Map();
    const literals = new Map<string, unknown>();
    for (const attribute of node.attributes) {
      if (!visualizerSceneAttributes.has(attribute.name)) {
        this.expressions.report(
          attribute.nameSpan,
          "hir:unknown-element-attribute",
          `\`${attribute.name}\` is not a Visualizer.Scene property.`,
        );
      }
      const valueType = this.expressions.infer(attribute.value, env);
      if (attribute.name === "models") {
        const read = readSceneModelsLiteral(attribute.value);
        models = read.ok ? read.models : null;
        if (!read.ok) {
          this.expressions.report(
            read.span,
            "hir:element-attribute-value",
            read.message,
          );
        }
      } else if (attribute.name === "camera" || attribute.name === "target") {
        if (!fitsSceneAttribute("vector", valueType)) {
          this.expressions.report(
            attribute.value.span,
            "hir:element-attribute-value",
            `\`${attribute.name}\` takes ${sceneAttributeKindHints.vector}, got ${formatHirType(valueType)}.`,
          );
        }
      } else if (
        valueType.kind !== "string" &&
        valueType.kind !== "unknown" &&
        valueType.kind !== "null"
      ) {
        this.expressions.report(
          attribute.value.span,
          "hir:element-attribute-value",
          `\`${attribute.name}\` must be a string.`,
        );
      } else if (attribute.value.kind === "stringLit") {
        literals.set(attribute.name, attribute.value.value);
      }
    }
    const parsed = parseVisualizerSceneOptions(literals);
    if (!parsed.ok) {
      this.expressions.report(
        node.attributes.find((attribute) => attribute.name === parsed.attribute)
          ?.value.span ?? node.span,
        "hir:element-attribute-value",
        parsed.message,
      );
    }
    for (const child of node.children) {
      this.check(child, env, { kind: "scene", models });
    }
  }

  /**
   * An element inside a scene: one of the scene's own, with attributes of
   * the kind each one declares. Only a group holds elements and only a
   * label holds text.
   */
  private checkSceneElement(
    node: ViewElement,
    env: Env,
    within: Extract<Within, { kind: "scene" | "label" }>,
  ): void {
    if (within.kind === "label") {
      this.expressions.report(
        node.span,
        "hir:element-child",
        "A `<label>` holds text, not elements.",
      );
      return;
    }
    if (node.tag === VIEW_FRAGMENT_TAG) {
      this.checkKey(node, env);
      for (const child of node.children) {
        this.check(child, env, within);
      }
      return;
    }
    const { tag } = node;
    if (!isSceneElementTag(tag)) {
      this.expressions.report(
        node.tagSpan,
        "hir:unknown-element",
        VIEW_ELEMENT_TAGS.has(tag) || tag === visualizerSvgTag
          ? `\`<${tag}>\` is an SVG element. A scene draws ${[...SCENE_ELEMENT_TAGS].join(", ")}.`
          : `\`<${tag}>\` cannot be drawn in a scene.`,
      );
      return;
    }
    for (const attribute of node.attributes) {
      const valueType = this.expressions.infer(attribute.value, env);
      const kind = sceneAttributeKind(tag, attribute.name);
      if (kind === null) {
        this.expressions.report(
          attribute.nameSpan,
          "hir:unknown-element-attribute",
          `\`${attribute.name}\` is not an attribute of \`<${tag}>\`.`,
        );
      } else if (!fitsSceneAttribute(kind, valueType)) {
        this.expressions.report(
          attribute.value.span,
          "hir:element-attribute-value",
          `\`${attribute.name}\` takes ${sceneAttributeKindHints[kind]}, got ${formatHirType(valueType)}.`,
        );
      } else if (kind === "color") {
        this.checkLiteralValue(attribute.value);
      } else if (
        kind === "model" &&
        attribute.value.kind === "stringLit" &&
        within.models !== null &&
        !within.models.has(attribute.value.value)
      ) {
        const declared = [...within.models.keys()];
        this.expressions.report(
          attribute.value.span,
          "hir:element-attribute-value",
          declared.length > 0
            ? `No model is named \`${attribute.value.value}\`. The scene declares ${declared.map((name) => `\`${name}\``).join(", ")}.`
            : `No model is named \`${attribute.value.value}\`. Declare it in \`models\` on \`<Visualizer.Scene>\`.`,
        );
      }
    }
    if (
      tag === "model" &&
      !node.attributes.some(({ name }) => name === "name")
    ) {
      this.expressions.report(
        node.tagSpan,
        "hir:element-attribute-value",
        "A `<model>` needs a `name`, one the scene declares in `models`.",
      );
    }
    this.checkKey(node, env);
    if (tag === "group" || tag === "label") {
      for (const child of node.children) {
        this.check(child, env, tag === "label" ? withinLabel : within);
      }
      return;
    }
    const [firstChild] = node.children;
    if (firstChild) {
      this.expressions.report(
        firstChild.span,
        "hir:element-child",
        `\`<${tag}>\` holds nothing. Put elements that move together in a \`<group>\`.`,
      );
    }
  }

  /** `style={{ ... }}`: a record of allowlisted properties with text values. */
  private checkStyle(value: HirExpr, valueType: HirType): void {
    if (valueType.kind === "unknown") {
      return;
    }
    if (valueType.kind !== "record") {
      this.expressions.report(
        value.span,
        "hir:element-attribute-value",
        `\`style\` takes an object like \`{{ backgroundColor: "white" }}\`, got ${formatHirType(valueType)}.`,
      );
      return;
    }
    const entries = value.kind === "recordLit" ? value.entries : [];
    for (const field of valueType.fields) {
      const entry = entries.find((candidate) => candidate.key === field.name);
      if (
        !VIEW_STYLE_PROPERTIES.has(field.name) &&
        !VIEW_LEGACY_STYLE_PROPERTIES.has(field.name)
      ) {
        this.expressions.report(
          entry?.keySpan ?? value.span,
          "hir:unknown-style-property",
          `\`${field.name}\` is not a style property a visualizer can set.`,
        );
      }
      if (!isTextualHirType(field.type)) {
        this.expressions.report(
          entry?.value.span ?? value.span,
          "hir:element-attribute-value",
          `Style values are numbers or strings, got ${formatHirType(field.type)}.`,
        );
      }
      if (entry) {
        this.checkLiteralValue(entry.value);
      }
    }
  }

  /** A literal string that could load a resource is reported where it is
   * written; computed strings are checked when rendered. */
  private checkLiteralValue(value: HirExpr): void {
    if (value.kind === "stringLit" && !isSafeViewValue(value.value)) {
      this.expressions.report(
        value.span,
        "hir:unsafe-value",
        "This value contains unsupported CSS or an external resource. Use supported styling functions and unquoted local references such as `url(#marker)`.",
      );
    }
  }

  /** Every return path must produce a single root: an SVG viewport or a scene. */
  checkRoot(node: ViewNode): void {
    switch (node.kind) {
      case "element":
        if (
          node.tag === visualizerSvgTag ||
          node.tag === visualizerSceneTag ||
          node.tag === "svg"
        ) {
          return;
        }
        break;
      case "let":
        this.checkRoot(node.body);
        return;
      case "cond":
        this.checkRoot(node.thenBranch);
        this.checkRoot(node.elseBranch);
        return;
      case "text":
      case "expr":
      case "map":
      case "and":
      case "empty":
        break;
    }
    this.expressions.report(
      node.span,
      "hir:visualizer-return",
      "A visualizer must return a single `<Visualizer.Svg>…</Visualizer.Svg>` or `<Visualizer.Scene>…</Visualizer.Scene>` element.",
    );
  }
}

/** Checks a lowered visualizer against what it draws, its place's colour or
 * its net's places, and the net's parameters, returning every diagnostic
 * found. */
export function checkViewHir(
  view: ViewHir,
  context: HirVisualizerContext,
): HirDiagnostic[] {
  const expressions = createHirExpressionChecker(context);
  const checker = new ViewChecker(expressions);
  const env = new Map<string, HirType>();
  if (view.props) {
    env.set(view.props.name, visualizerPropsType(context));
  }
  checker.check(view.body, env);
  checker.checkRoot(view.body);
  return [...expressions.diagnostics];
}
