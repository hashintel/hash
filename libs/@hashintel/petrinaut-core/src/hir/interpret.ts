/**
 * Direct evaluation of HIR functions — the execution backend for scenario
 * surfaces.
 *
 * Scenario compilation runs once per run or optimization trial (cold code),
 * so the HIR is interpreted rather than emitted as JavaScript: no
 * `new Function`, no sandbox, and dynamic-length shapes (`range(n).map(...)`)
 * that the buffer emitters cannot unroll evaluate naturally.
 *
 * The tree is pure, non-recursive and loop-free, so evaluation always
 * terminates; `range(...)` is the one unbounded allocation and carries the
 * `MAX_RANGE_LENGTH` ceiling. Terminating is not finishing soon: nested
 * `.map(...)` calls multiply, so a caller that draws code it did not write
 * gives a `HirInterpretBudget`. Records are built without a prototype because
 * their keys are user-authored (see `validation/record-keys.ts`).
 *
 * The view HIR evaluates a visualizer's expressions through
 * `interpretHirExpr` with the visualizer's rules, so no JavaScript from the
 * net ever runs there either.
 */
import { range } from "../scenario/helpers";
import {
  createUserKeyedRecord,
  defineOwn,
  getOwn,
} from "../validation/record-keys";

import type { HirExpr, HirFunction, Span } from "./hir";

export type HirValue =
  | number
  | boolean
  | string
  | bigint
  | null
  | HirValue[]
  | { [key: string]: HirValue };

/** Ambient values for `parameters.<name>` and `scenario.<name>` reads. */
export type HirInterpretBindings = {
  parameters: Readonly<Record<string, number | boolean>>;
  scenario: Readonly<Record<string, number | boolean>>;
};

/** Evaluation failure, positioned in the user-visible source text. */
export class HirInterpretError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(message);
    this.name = "HirInterpretError";
    this.span = span;
  }
}

type Env = ReadonlyMap<string, HirValue>;

/**
 * How an index past the end reads. Scenario code treats it as the bug it
 * is; a visualizer keeps JavaScript's `undefined`, surfaced as `null`, so
 * `tokens[0] || fallback` draws an empty place.
 */
export type HirInterpretOptions = {
  outOfRangeIndex?: "error" | "null";
  /** What the evaluation may spend. No limit where none is given. */
  budget?: HirInterpretBudget;
};

/**
 * The steps left to an evaluation. Several evaluations given one budget
 * share it, so a picture made of many expressions is bounded as a whole.
 */
export class HirInterpretBudget {
  constructor(private steps: number) {}

  /** Takes `steps` off the budget, and ends the evaluation where it has fewer. */
  spend(steps: number, span: Span): void {
    this.steps -= steps;
    if (this.steps < 0) {
      throw new HirInterpretError("This code takes too many steps.", span);
    }
  }

  /** Takes off what holding or reading `text` costs: a step per 64 characters. */
  spendText(text: string, span: Span): void {
    this.spend(text.length / 64, span);
  }
}

type Evaluation = {
  bindings: HirInterpretBindings;
  outOfRangeIndex: "error" | "null";
  budget: HirInterpretBudget | undefined;
};

const CONSTANT_VALUES = {
  PI: Math.PI,
  E: Math.E,
  Infinity,
  NaN,
} as const;

function truthy(value: HirValue): boolean {
  return Boolean(value);
}

function asNumber(value: HirValue, span: Span, what: string): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  throw new HirInterpretError(`${what} must be a number.`, span);
}

/** Text for an interpolated or concatenated value, as JavaScript writes it. */
function asText(value: HirValue, span: Span): string {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "boolean":
    case "bigint":
      return String(value);
    default:
      if (value === null) {
        return "null";
      }
      throw new HirInterpretError(
        "Only numbers, strings and booleans can be written as text.",
        span,
      );
  }
}

function isRecord(value: HirValue): value is { [key: string]: HirValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A copy of `env` to bind names in. Copying takes a step per name it holds. */
function scopeWithin(env: Env, { budget }: Evaluation, span: Span) {
  budget?.spend(env.size, span);
  return new Map(env);
}

function evalExpr(expr: HirExpr, env: Env, evaluation: Evaluation): HirValue {
  const { bindings, budget } = evaluation;
  budget?.spend(1, expr.span);
  switch (expr.kind) {
    case "numberLit":
      return expr.value;
    case "boolLit":
      return expr.value;
    case "stringLit":
      return expr.value;
    case "constant":
      return CONSTANT_VALUES[expr.name];
    case "localRef": {
      const value = env.get(expr.name);
      if (value === undefined) {
        throw new HirInterpretError(
          `Unknown identifier \`${expr.name}\`.`,
          expr.span,
        );
      }
      return value;
    }
    case "paramRef": {
      const value = getOwn(bindings.parameters, expr.name);
      if (value === undefined) {
        throw new HirInterpretError(
          `Unknown parameter \`${expr.name}\`.`,
          expr.span,
        );
      }
      return value;
    }
    case "metricRef":
      throw new HirInterpretError(
        `Metric \`${expr.name}\` cannot be read here.`,
        expr.span,
      );
    case "scenarioRef": {
      const value = getOwn(bindings.scenario, expr.name);
      if (value === undefined) {
        throw new HirInterpretError(
          `Unknown scenario parameter \`${expr.name}\`.`,
          expr.span,
        );
      }
      return value;
    }
    case "fieldAccess": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!isRecord(target)) {
        throw new HirInterpretError(
          `Cannot access \`${expr.field}\` here.`,
          expr.fieldSpan,
        );
      }
      const value = getOwn(target, expr.field);
      if (value === undefined) {
        throw new HirInterpretError(
          `\`${expr.field}\` does not exist here.`,
          expr.fieldSpan,
        );
      }
      return value;
    }
    case "indexAccess": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!Array.isArray(target)) {
        throw new HirInterpretError("Only arrays can be indexed.", expr.span);
      }
      const index = asNumber(
        evalExpr(expr.index, env, evaluation),
        expr.index.span,
        "An array index",
      );
      if (!Number.isInteger(index) || index < 0 || index >= target.length) {
        if (evaluation.outOfRangeIndex === "null") {
          return null;
        }
        throw new HirInterpretError(
          `Index ${String(index)} is out of bounds — the array has ${target.length} element(s).`,
          expr.span,
        );
      }
      return target[index]!;
    }
    case "length": {
      const target = evalExpr(expr.target, env, evaluation);
      if (Array.isArray(target) || typeof target === "string") {
        return target.length;
      }
      throw new HirInterpretError(
        "`.length` is only available on arrays and strings.",
        expr.span,
      );
    }
    case "unary": {
      const operand = evalExpr(expr.operand, env, evaluation);
      if (expr.op === "!") {
        return !truthy(operand);
      }
      const value = asNumber(
        operand,
        expr.operand.span,
        `The operand of \`${expr.op}\``,
      );
      return expr.op === "-" ? -value : value;
    }
    case "binary": {
      const left = evalExpr(expr.left, env, evaluation);
      // Short-circuiting operators evaluate the right side lazily, with
      // JavaScript's value semantics (they return an operand, not a coerced
      // boolean) — the type checker constrains both sides to booleans.
      if (expr.op === "&&") {
        return truthy(left) ? evalExpr(expr.right, env, evaluation) : left;
      }
      if (expr.op === "||") {
        return truthy(left) ? left : evalExpr(expr.right, env, evaluation);
      }
      const right = evalExpr(expr.right, env, evaluation);
      if (expr.op === "==" || expr.op === "!=") {
        // Two texts of one length are read until they differ.
        if (
          typeof left === "string" &&
          typeof right === "string" &&
          left.length === right.length
        ) {
          budget?.spendText(left, expr.span);
        }
        return (left === right) === (expr.op === "==");
      }
      // String concatenation, as JavaScript's `+` does when either side is
      // a string. The type checker admits it on the visualizer surface only.
      if (
        expr.op === "+" &&
        (typeof left === "string" || typeof right === "string")
      ) {
        const text =
          asText(left, expr.left.span) + asText(right, expr.right.span);
        budget?.spendText(text, expr.span);
        return text;
      }
      const leftNumber = asNumber(
        left,
        expr.left.span,
        `\`${expr.op}\` operands`,
      );
      const rightNumber = asNumber(
        right,
        expr.right.span,
        `\`${expr.op}\` operands`,
      );
      switch (expr.op) {
        case "+":
          return leftNumber + rightNumber;
        case "-":
          return leftNumber - rightNumber;
        case "*":
          return leftNumber * rightNumber;
        case "/":
          return leftNumber / rightNumber;
        case "%":
          return leftNumber % rightNumber;
        case "**":
          return leftNumber ** rightNumber;
        case "<":
          return leftNumber < rightNumber;
        case "<=":
          return leftNumber <= rightNumber;
        case ">":
          return leftNumber > rightNumber;
        case ">=":
          return leftNumber >= rightNumber;
      }
    }
    case "cond":
      return truthy(evalExpr(expr.condition, env, evaluation))
        ? evalExpr(expr.thenBranch, env, evaluation)
        : evalExpr(expr.elseBranch, env, evaluation);
    case "let": {
      const scoped = scopeWithin(env, evaluation, expr.span);
      for (const binding of expr.bindings) {
        scoped.set(binding.name, evalExpr(binding.value, scoped, evaluation));
      }
      return evalExpr(expr.body, scoped, evaluation);
    }
    case "mathCall": {
      const args = expr.args.map((argument) =>
        asNumber(
          evalExpr(argument, env, evaluation),
          argument.span,
          `\`Math.${expr.fn}\` arguments`,
        ),
      );
      // Every HIR math builtin is variadic-compatible at runtime; the
      // per-function arity is enforced by the type checker.
      return (Math[expr.fn] as (...values: number[]) => number)(...args);
    }
    case "rangeCall": {
      const args = expr.args.map((argument) =>
        asNumber(
          evalExpr(argument, env, evaluation),
          argument.span,
          "`range(...)` arguments",
        ),
      );
      let values: number[];
      try {
        values = range(args[0]!, args[1], args[2]);
      } catch (error) {
        throw new HirInterpretError(
          error instanceof Error ? error.message : String(error),
          expr.span,
        );
      }
      budget?.spend(values.length, expr.span);
      return values;
    }
    case "recordLit": {
      const record = createUserKeyedRecord<HirValue>();
      for (const entry of expr.entries) {
        defineOwn(record, entry.key, evalExpr(entry.value, env, evaluation));
      }
      return record;
    }
    case "arrayLit":
      return expr.elements.map((element) => evalExpr(element, env, evaluation));
    case "arrayMap": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!Array.isArray(target)) {
        throw new HirInterpretError(
          "`.map(...)` is only available on arrays.",
          expr.target.span,
        );
      }
      return target.map((element, index) => {
        const scoped = scopeWithin(env, evaluation, expr.span);
        scoped.set(expr.param.name, element);
        if (expr.indexParam) {
          scoped.set(expr.indexParam.name, index);
        }
        return evalExpr(expr.body, scoped, evaluation);
      });
    }
    case "arrayReduce": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!Array.isArray(target)) {
        throw new HirInterpretError(
          "`.reduce(...)` is only available on arrays.",
          expr.target.span,
        );
      }
      let accumulator = evalExpr(expr.initial, env, evaluation);
      for (const [index, element] of target.entries()) {
        const scoped = scopeWithin(env, evaluation, expr.span);
        scoped.set(expr.accParam.name, accumulator);
        scoped.set(expr.param.name, element);
        if (expr.indexParam) {
          scoped.set(expr.indexParam.name, index);
        }
        accumulator = evalExpr(expr.body, scoped, evaluation);
      }
      return accumulator;
    }
    case "arrayConcat": {
      const left = evalExpr(expr.left, env, evaluation);
      const right = evalExpr(expr.right, env, evaluation);
      if (!Array.isArray(left) || !Array.isArray(right)) {
        throw new HirInterpretError(
          "`.concat(...)` is only available on arrays.",
          expr.span,
        );
      }
      budget?.spend(left.length + right.length, expr.span);
      return [...left, ...right];
    }
    case "stringCall": {
      const target = evalExpr(expr.target, env, evaluation);
      const argument = evalExpr(expr.argument, env, evaluation);
      if (typeof target !== "string" || typeof argument !== "string") {
        throw new HirInterpretError(
          `\`.${expr.fn}(...)\` is only available on strings.`,
          expr.span,
        );
      }
      budget?.spendText(target, expr.span);
      return target[expr.fn](argument);
    }
    case "uuidGenerate":
    case "uuidFrom":
    case "distribution":
    case "distributionMap":
      throw new HirInterpretError(
        "Distributions and UUID helpers are not available in scenario code.",
        expr.span,
      );
    case "nullLit":
      return null;
    case "templateLit": {
      let text = expr.quasis[0] ?? "";
      for (const [index, expression] of expr.expressions.entries()) {
        text +=
          asText(evalExpr(expression, env, evaluation), expression.span) +
          (expr.quasis[index + 1] ?? "");
        budget?.spendText(text, expr.span);
      }
      return text;
    }
    case "arraySlice": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!Array.isArray(target)) {
        throw new HirInterpretError(
          "`.slice(...)` is only available on arrays.",
          expr.target.span,
        );
      }
      const bound = (argument: HirExpr | undefined): number | undefined =>
        argument === undefined
          ? undefined
          : asNumber(
              evalExpr(argument, env, evaluation),
              argument.span,
              "`.slice(...)` arguments",
            );
      const sliced = target.slice(bound(expr.start), bound(expr.end));
      budget?.spend(sliced.length, expr.span);
      return sliced;
    }
    case "arrayFilter": {
      const target = evalExpr(expr.target, env, evaluation);
      if (!Array.isArray(target)) {
        throw new HirInterpretError(
          "`.filter(...)` is only available on arrays.",
          expr.target.span,
        );
      }
      return target.filter((element, index) => {
        const scoped = scopeWithin(env, evaluation, expr.span);
        scoped.set(expr.param.name, element);
        if (expr.indexParam) {
          scoped.set(expr.indexParam.name, index);
        }
        return truthy(evalExpr(expr.body, scoped, evaluation));
      });
    }
    case "numberFormat": {
      const target = asNumber(
        evalExpr(expr.target, env, evaluation),
        expr.target.span,
        "`.toFixed(...)` target",
      );
      const digits =
        expr.digits === undefined
          ? 0
          : asNumber(
              evalExpr(expr.digits, env, evaluation),
              expr.digits.span,
              "`.toFixed(...)` digits",
            );
      if (!Number.isInteger(digits) || digits < 0 || digits > 100) {
        throw new HirInterpretError(
          "`.toFixed(...)` takes a whole number of digits between 0 and 100.",
          expr.digits?.span ?? expr.span,
        );
      }
      return target.toFixed(digits);
    }
  }
}

/**
 * Evaluates one expression under `locals` (the enclosing `let` and callback
 * bindings) and the ambient bindings. Analyses that walk the tree themselves,
 * such as a constraint's margin or the view HIR's interpreter, evaluate
 * their operands through this.
 */
export function interpretHirExpr(
  expr: HirExpr,
  locals: ReadonlyMap<string, HirValue>,
  bindings: HirInterpretBindings,
  options: HirInterpretOptions = {},
): HirValue {
  return evalExpr(expr, locals, {
    bindings,
    outOfRangeIndex: options.outOfRangeIndex ?? "error",
    budget: options.budget,
  });
}

/**
 * Evaluates a lowered (and, at the caller's responsibility, type-checked)
 * HIR function with the given ambient bindings. Scenario functions declare
 * no parameters — `parameters` and `scenario` reads resolve through
 * `bindings`. Throws `HirInterpretError` (positioned in the user source) on
 * evaluation failure.
 */
export function interpretHir(
  fn: HirFunction,
  bindings: HirInterpretBindings,
): HirValue {
  return evalExpr(fn.body, new Map(), {
    bindings,
    outOfRangeIndex: "error",
    budget: undefined,
  });
}
