/**
 * Checks a lowered visualizer against its place or its net: the elements, attributes
 * and style properties it draws are in the allowlists, their values are
 * text-like, literal values load no resource, and the picture itself
 * is an element. Every expression is typed by the expression HIR's checker
 * under the `visualizer` surface, with the props and callback parameters
 * bound as the view tree introduces them.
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
  isSafeViewValue,
  VIEW_ELEMENT_ATTRIBUTES,
  VIEW_ELEMENT_TAGS,
  VIEW_LEGACY_STYLE_PROPERTIES,
  VIEW_STYLE_PROPERTIES,
} from "./view-elements";
import { VIEW_FRAGMENT_TAG } from "./view-hir";
import {
  visualizerSvgTag,
  visualizerSvgAttributes,
  parseVisualizerSvgOptions,
} from "./visualizer-svg";

import type { HirDiagnostic, HirExpr, HirType } from "../hir/hir";
import type { HirVisualizerContext } from "../hir/surface-context";
import type { HirExpressionChecker } from "../hir/typecheck";
import type { ViewElement, ViewHir, ViewNode } from "./view-hir";

type Env = ReadonlyMap<string, HirType>;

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

  check(node: ViewNode, env: Env, root = true): void {
    switch (node.kind) {
      case "element":
        this.checkElement(node, env, root);
        return;
      case "text":
      case "empty":
        return;
      case "expr": {
        const type = this.expressions.infer(node.expr, env);
        if (!isWritableViewType(type)) {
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
        this.check(node.thenBranch, env, root);
        this.check(node.elseBranch, env, root);
        return;
      case "and":
        this.expressions.infer(node.condition, env);
        this.check(node.body, env, root);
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
        this.check(node.body, scoped, root);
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
        this.check(node.body, scoped, root);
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
  private checkElement(node: ViewElement, env: Env, root: boolean): void {
    const isSvg = node.tag === visualizerSvgTag;
    if (isSvg && !root) {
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
    if (node.key) {
      const keyType = this.expressions.infer(node.key, env);
      if (!isTextualHirType(keyType)) {
        this.expressions.report(
          node.key.span,
          "hir:element-attribute-value",
          `\`key\` takes a number or string, got ${formatHirType(keyType)}.`,
        );
      }
    }
    for (const child of node.children) {
      this.check(child, env, false);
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

  /** Every return path must produce a single SVG viewport. */
  checkRoot(node: ViewNode): void {
    switch (node.kind) {
      case "element":
        if (node.tag === visualizerSvgTag || node.tag === "svg") return;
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
      "A visualizer must return a single `<Visualizer.Svg>…</Visualizer.Svg>` element.",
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
