/**
 * Direct evaluation of a lowered visualizer into element values the UI
 * renders, so no JavaScript from the net ever runs. Expressions evaluate
 * through the expression HIR's interpreter under the visualizer's rules: an
 * index past the end reads as `null`, as JavaScript's `undefined` would, so
 * `tokens[0] || fallback` draws an empty place. A net can come from anyone
 * and a picture is drawn where the editor runs, so one picture has a budget:
 * one that needs more is an error, as any other failure of its code is.
 */
import {
  HirInterpretBudget,
  HirInterpretError,
  interpretHirExpr,
} from "../hir/interpret";

import type { HirExpr, Span } from "../hir/hir";
import type { HirInterpretBindings, HirValue } from "../hir/interpret";
import type { ViewHir, ViewNode } from "./view-hir";

/**
 * A rendered element: the tag, its attributes, its React key and its
 * children, as plain data. A class rather than a record so it cannot be
 * confused with a user-keyed record (`instanceof` tells them apart).
 */
export class ViewElementValue {
  constructor(
    readonly tag: string,
    readonly attributes: ReadonlyMap<string, HirValue>,
    readonly key: HirValue | undefined,
    readonly children: readonly ViewValue[],
  ) {}
}

/** What a view node evaluates to: an element, a value written as text, or
 * one of those per array item. */
export type ViewValue = HirValue | ViewElementValue | readonly ViewValue[];

/** The tokens of one place for one frame, one record per token. */
export type ViewTokens = readonly Readonly<Record<string, HirValue>>[];

/**
 * The places of a net for one frame, by display name: how many tokens each
 * holds, and one record per token. Keyed by names a user chose: build it
 * with no prototype (`createUserKeyedRecord`).
 */
export type ViewPlaces = Readonly<
  Record<string, { count: number; tokens: ViewTokens }>
>;

/** What a visualizer draws: the tokens of a place, or the places of a net. */
export type ViewSubject = { tokens: ViewTokens } | { places: ViewPlaces };

/** The component's props for one frame. */
export type ViewProps = {
  width: number;
  height: number;
  parameters: HirInterpretBindings["parameters"];
} & ViewSubject;

type Locals = ReadonlyMap<string, HirValue>;

/** The steps one picture may take. */
const maxPictureSteps = 2_000_000;

/**
 * The steps a node of the page takes: an element, on top of its attributes,
 * or a text. The browser lays out and paints what one step makes, so nodes
 * run out long before plain values do, at a hundred thousand of them.
 */
const stepsPerNode = 20;

/**
 * The characters a step writes into the page. Laying a character out costs
 * far more than holding it, so they run out at eight million.
 */
const writtenCharactersPerStep = 4;

class ViewInterpreter {
  private readonly bindings: HirInterpretBindings;
  private readonly budget = new HirInterpretBudget(maxPictureSteps);

  constructor(parameters: HirInterpretBindings["parameters"]) {
    this.bindings = { parameters, scenario: {} };
  }

  private evaluate(expr: HirExpr, locals: Locals): HirValue {
    return interpretHirExpr(expr, locals, this.bindings, {
      outOfRangeIndex: "null",
      budget: this.budget,
    });
  }

  /** Evaluates what an element holds in an attribute or as its key. */
  private evaluateAttribute(expr: HirExpr, locals: Locals): HirValue {
    const value = this.evaluate(expr, locals);
    this.spendWritten(value, expr.span, 0);
    return value;
  }

  /** Evaluates what is written between tags, where each text is a node. */
  private evaluateChild(expr: HirExpr, locals: Locals): HirValue {
    const value = this.evaluate(expr, locals);
    this.spendWritten(value, expr.span, stepsPerNode);
    return value;
  }

  /**
   * Spends what writing `value` out takes, `stepsPerText` for each text or
   * number in it. A list can hold one list twice and that one another twice,
   * so a value of a few entries can write out as millions.
   */
  private spendWritten(
    value: HirValue,
    span: Span,
    stepsPerText: number,
  ): void {
    if (typeof value === "string") {
      this.budget.spend(
        stepsPerText + value.length / writtenCharactersPerStep,
        span,
      );
    } else if (typeof value === "number" || typeof value === "bigint") {
      this.budget.spend(stepsPerText, span);
    } else if (typeof value === "object" && value !== null) {
      const items = Array.isArray(value) ? value : Object.values(value);
      this.budget.spend(items.length, span);
      for (const item of items) {
        this.spendWritten(item, span, stepsPerText);
      }
    }
  }

  private scopeWithin(locals: Locals, span: Span): Map<string, HirValue> {
    this.budget.spend(locals.size, span);
    return new Map(locals);
  }

  draw(node: ViewNode, locals: Locals): ViewValue {
    this.budget.spend(1, node.span);
    switch (node.kind) {
      case "element": {
        this.budget.spend(stepsPerNode, node.span);
        const attributes = new Map<string, HirValue>();
        for (const attribute of node.attributes) {
          attributes.set(
            attribute.name,
            this.evaluateAttribute(attribute.value, locals),
          );
        }
        return new ViewElementValue(
          node.tag,
          attributes,
          node.key === undefined
            ? undefined
            : this.evaluateAttribute(node.key, locals),
          node.children.map((child) => this.draw(child, locals)),
        );
      }
      case "text":
        this.spendWritten(node.value, node.span, stepsPerNode);
        return node.value;
      case "expr":
        return this.evaluateChild(node.expr, locals);
      case "empty":
        return null;
      case "cond":
        return this.evaluate(node.condition, locals)
          ? this.draw(node.thenBranch, locals)
          : this.draw(node.elseBranch, locals);
      case "and": {
        // JavaScript's `&&` yields its left operand when that is falsy, and
        // React writes a `0` from it; `null`, `false` and `""` draw nothing.
        const condition = this.evaluateChild(node.condition, locals);
        return condition ? this.draw(node.body, locals) : condition;
      }
      case "map": {
        const target = this.evaluate(node.target, locals);
        if (!Array.isArray(target)) {
          throw new HirInterpretError(
            "`.map(...)` is only available on arrays.",
            node.target.span,
          );
        }
        return target.map((item, index) => {
          const scoped = this.scopeWithin(locals, node.span);
          scoped.set(node.param.name, item);
          if (node.indexParam) {
            scoped.set(node.indexParam.name, index);
          }
          return this.draw(node.body, scoped);
        });
      }
      case "let": {
        const scoped = this.scopeWithin(locals, node.span);
        for (const binding of node.bindings) {
          scoped.set(binding.name, this.evaluate(binding.value, scoped));
        }
        return this.draw(node.body, scoped);
      }
    }
  }
}

/**
 * Draws one frame: evaluates a lowered (and, at the caller's responsibility,
 * checked) visualizer over what it draws, a place's tokens or a net's
 * places, and the net's parameters. Throws `HirInterpretError`, positioned
 * in the user source, on evaluation failure and for a picture that takes more
 * than its budget.
 */
export function interpretViewHir(view: ViewHir, props: ViewProps): ViewValue {
  const locals = new Map<string, HirValue>();
  if (view.props) {
    locals.set(view.props.name, {
      width: props.width,
      height: props.height,
      ...("places" in props
        ? { places: props.places as unknown as HirValue }
        : { tokens: props.tokens as HirValue }),
      parameters: props.parameters as HirValue,
    });
  }
  return new ViewInterpreter(props.parameters).draw(view.body, locals);
}
