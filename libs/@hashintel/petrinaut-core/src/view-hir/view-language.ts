/**
 * A picture language other than the editor's own: the elements a visualizer
 * may write, given as a table, so that code in it is lowered and checked by
 * the same pipeline as a `Visualizer.Svg`.
 *
 * A plugin that draws a net's visualizers states its language this way. The
 * table is plain data, so it reaches the language worker with the code. The
 * code is still JavaScript with JSX over `places`, `parameters`, `width` and
 * `height`: only the elements differ. What the table cannot say, such as a
 * number that must be positive, the language's owner checks on the lowered
 * view.
 */
import { formatHirType, HIR_TYPE_INT, HIR_TYPE_UNKNOWN } from "../hir/hir";
import { createHirExpressionChecker } from "../hir/typecheck";
import { isWritableViewType, visualizerPropsType } from "./check-view";
import { VIEW_FRAGMENT_TAG } from "./view-hir";

import type { HirDiagnostic, HirExpr, HirType } from "../hir/hir";
import type { HirVisualizerContext } from "../hir/surface-context";
import type { HirExpressionChecker } from "../hir/typecheck";
import type { ViewElement, ViewHir, ViewNode } from "./view-hir";

/** The kind of value an attribute holds. */
export type ViewAttributeKind =
  | "number"
  /** Three numbers, such as a position. */
  | "vector"
  /** One number, or three numbers. */
  | "size"
  | "color"
  | "text"
  | "boolean"
  /** One of these strings. */
  | { readonly oneOf: readonly string[] }
  /** An object of these fields, every one of them optional. */
  | { readonly record: Readonly<Record<string, ViewAttributeKind>> }
  /** An object of fields the code names itself, each holding this kind. */
  | { readonly map: ViewAttributeKind };

/** One element of a language. */
export type ViewLanguageElement = {
  /** The attributes the element takes, each with the kind of value it holds. */
  attributes: Readonly<Record<string, ViewAttributeKind>>;
  /** What the element holds: other elements, text, or nothing when left out. */
  children?: "elements" | "text";
};

/** The elements a picture is written with. */
export type ViewLanguage = {
  /**
   * The element every picture returns, as the code writes it. A name with a
   * dot, such as `Animated.Scene`, is one name.
   */
  root: string;
  /** Every element by name, the root included. */
  elements: Readonly<Record<string, ViewLanguageElement>>;
};

/** The element `tag` of `language`, or `null` for a name it does not hold. */
export const viewLanguageElement = (
  language: ViewLanguage,
  tag: string,
): ViewLanguageElement | null =>
  Object.hasOwn(language.elements, tag)
    ? (language.elements[tag] ?? null)
    : null;

/** How the elements of `language` are listed in a message. */
export const describeViewLanguage = (language: ViewLanguage): string => {
  const inside = Object.keys(language.elements).filter(
    (tag) => tag !== language.root,
  );
  return inside.length > 0
    ? `Use ${language.root} with ${inside.join(", ")}.`
    : `Use ${language.root}.`;
};

const kindHints: Record<Extract<ViewAttributeKind, string>, string> = {
  number: "a number",
  vector: "three numbers, as in `[0, 1, 0]`",
  size: "a number, or three numbers as in `[1, 2, 1]`",
  color: 'a colour, as in `"#2563eb"`',
  text: "a string",
  boolean: "`true` or `false`",
};

const quoted = (words: readonly string[]): string =>
  words.map((word) => `\`"${word}"\``).join(", ");

/** How a value of `kind` is written, for messages. */
const describeKind = (kind: ViewAttributeKind): string => {
  if (typeof kind === "string") {
    return kindHints[kind];
  }
  if ("oneOf" in kind) {
    return `one of ${quoted(kind.oneOf)}`;
  }
  return "record" in kind
    ? `an object of ${Object.keys(kind.record).join(", ")}`
    : `an object of names, each ${describeKind(kind.map)}`;
};

/** The kind of `field` in a record of `fields`, or `undefined` for a name it does not hold. */
const fieldKind = (
  fields: Readonly<Record<string, ViewAttributeKind>>,
  field: string,
): ViewAttributeKind | undefined =>
  Object.hasOwn(fields, field) ? fields[field] : undefined;

type ObjectKind = Exclude<ViewAttributeKind, string | { oneOf: unknown }>;

/** The kind `field` holds in an object of `kind`, or `undefined` for a field it does not take. */
const heldKind = (
  kind: ObjectKind,
  field: string,
): ViewAttributeKind | undefined =>
  "map" in kind ? kind.map : fieldKind(kind.record, field);

const isNumeric = (type: HirType): boolean =>
  type.kind === "real" || type.kind === "int" || type.kind === "unknown";

const isVector = (type: HirType): boolean =>
  type.kind === "array" &&
  isNumeric(type.element) &&
  (type.length === undefined || type.length === 3);

/** Whether a value of `type` can be what an attribute of `kind` holds. */
const fitsAttribute = (kind: ViewAttributeKind, type: HirType): boolean => {
  if (type.kind === "unknown" || type.kind === "null") {
    return true;
  }
  if (typeof kind !== "string") {
    if ("oneOf" in kind) {
      return type.kind === "string";
    }
    return (
      type.kind === "record" &&
      type.fields.every((field) => {
        const held = heldKind(kind, field.name);
        return held !== undefined && fitsAttribute(held, field.type);
      })
    );
  }
  switch (kind) {
    case "number":
      return isNumeric(type);
    case "vector":
      return isVector(type);
    case "size":
      return isNumeric(type) || isVector(type);
    case "color":
    case "text":
      return type.kind === "string";
    case "boolean":
      return type.kind === "bool";
  }
};

/** The strings a value can be where the code writes them out: a literal, or either side of a conditional. */
const writtenStrings = (
  value: HirExpr,
): Extract<HirExpr, { kind: "stringLit" }>[] => {
  switch (value.kind) {
    case "stringLit":
      return [value];
    case "cond":
      return [
        ...writtenStrings(value.thenBranch),
        ...writtenStrings(value.elseBranch),
      ];
    default:
      return [];
  }
};

type Env = ReadonlyMap<string, HirType>;

class LanguageChecker {
  constructor(
    private readonly expressions: HirExpressionChecker,
    private readonly language: ViewLanguage,
  ) {}

  /** Checks `node`, which sits in `holder`: `null` at the top of the picture. */
  check(node: ViewNode, env: Env, holder: ViewElement | null): void {
    switch (node.kind) {
      case "element":
        this.checkElement(node, env, holder);
        return;
      case "text":
        this.checkText(node, holder);
        return;
      case "empty":
        return;
      case "expr": {
        const type = this.expressions.infer(node.expr, env);
        if (this.checkText(node, holder) && !isWritableViewType(type)) {
          this.expressions.report(
            node.span,
            "hir:element-child",
            `An element can contain text and numbers, not ${formatHirType(type)}.`,
          );
        }
        return;
      }
      case "cond":
        this.expressions.infer(node.condition, env);
        this.check(node.thenBranch, env, holder);
        this.check(node.elseBranch, env, holder);
        return;
      case "and":
        this.expressions.infer(node.condition, env);
        this.check(node.body, env, holder);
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
        this.check(node.body, scoped, holder);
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
        this.check(node.body, scoped, holder);
      }
    }
  }

  /** Reports text where none is drawn. Returns whether `holder` holds text. */
  private checkText(node: ViewNode, holder: ViewElement | null): boolean {
    const holds = holder
      ? viewLanguageElement(this.language, holder.tag)?.children
      : undefined;
    if (holds === "text") {
      return true;
    }
    this.expressions.report(
      node.span,
      "hir:element-child",
      holder
        ? `\`<${holder.tag}>\` holds no text.`
        : `A picture is one \`<${this.language.root}>\` element.`,
    );
    return false;
  }

  private checkElement(
    node: ViewElement,
    env: Env,
    holder: ViewElement | null,
  ): void {
    if (node.tag === VIEW_FRAGMENT_TAG) {
      for (const child of node.children) {
        this.check(child, env, holder);
      }
      return;
    }
    const element = viewLanguageElement(this.language, node.tag);
    if (!element) {
      this.expressions.report(
        node.tagSpan,
        "hir:unknown-element",
        `\`<${node.tag}>\` cannot be drawn here. ${describeViewLanguage(this.language)}`,
      );
      return;
    }
    if (node.tag === this.language.root && holder !== null) {
      this.expressions.report(
        node.tagSpan,
        "hir:visualizer-return",
        `${this.language.root} can only be the root, not a child.`,
      );
    }
    const holds = holder
      ? viewLanguageElement(this.language, holder.tag)?.children
      : "elements";
    if (holds !== "elements") {
      this.expressions.report(
        node.tagSpan,
        "hir:element-child",
        holds === "text"
          ? `\`<${holder?.tag}>\` holds text, not elements.`
          : `\`<${holder?.tag}>\` holds nothing.`,
      );
    }
    if (node.key) {
      this.expressions.infer(node.key, env);
    }
    for (const attribute of node.attributes) {
      const kind = fieldKind(element.attributes, attribute.name);
      this.expressions.infer(attribute.value, env);
      if (kind === undefined) {
        this.expressions.report(
          attribute.nameSpan,
          "hir:unknown-element-attribute",
          `\`${attribute.name}\` is not an attribute of \`<${node.tag}>\`.`,
        );
      } else {
        this.checkValue(attribute.name, kind, attribute.value);
      }
    }
    for (const child of node.children) {
      this.check(child, env, node);
    }
  }

  /**
   * Checks the value written for `name`, an attribute or a field of one,
   * against its kind. The value was inferred with its attribute, so every
   * part of it has its type.
   */
  private checkValue(
    name: string,
    kind: ViewAttributeKind,
    value: HirExpr,
  ): void {
    if (typeof kind !== "string") {
      if (!("oneOf" in kind) && value.kind === "recordLit") {
        // An object written out is checked field by field, each where it is.
        for (const entry of value.entries) {
          const held = heldKind(kind, entry.key);
          if (held !== undefined) {
            this.checkValue(entry.key, held, entry.value);
          } else if ("record" in kind) {
            this.expressions.report(
              entry.keySpan,
              "hir:unknown-element-attribute",
              `\`${entry.key}\` is not a field of \`${name}\`. It takes ${Object.keys(kind.record).join(", ")}.`,
            );
          }
        }
        return;
      }
      if ("oneOf" in kind) {
        for (const written of writtenStrings(value)) {
          if (!kind.oneOf.includes(written.value)) {
            this.expressions.report(
              written.span,
              "hir:element-attribute-value",
              `\`${name}\` takes ${describeKind(kind)}, not \`"${written.value}"\`.`,
            );
          }
        }
      }
    }
    const type = this.expressions.types.get(value.id) ?? HIR_TYPE_UNKNOWN;
    if (!fitsAttribute(kind, type)) {
      this.expressions.report(
        value.span,
        "hir:element-attribute-value",
        `\`${name}\` takes ${describeKind(kind)}, not ${formatHirType(type)}.`,
      );
    }
  }

  /** Every return path produces the language's root. */
  checkRoot(node: ViewNode): void {
    switch (node.kind) {
      case "element":
        if (node.tag === this.language.root) {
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
      `A visualizer must return a single \`<${this.language.root}>…</${this.language.root}>\` element.`,
    );
  }
}

/**
 * Checks a view lowered in `language` against what it draws: its elements
 * and attributes are the language's, each value is of its attribute's kind,
 * and every expression types under the `visualizer` surface.
 */
export function checkViewInLanguage(
  view: ViewHir,
  context: HirVisualizerContext,
  language: ViewLanguage,
): HirDiagnostic[] {
  const expressions = createHirExpressionChecker(context);
  const checker = new LanguageChecker(expressions, language);
  const env = new Map<string, HirType>();
  if (view.props) {
    env.set(view.props.name, visualizerPropsType(context));
  }
  checker.check(view.body, env, null);
  checker.checkRoot(view.body);
  return [...expressions.diagnostics];
}
