import {
  computeTokenSlotLayout,
  type TokenSlotLayout,
} from "../tokens/token-layout";
/**
 * Buffer-ABI JavaScript emission for lambdas, transition kernels and
 * metrics.
 *
 * Emitted functions read token attributes straight out of the engine's packed
 * token bytes at statically-resolved offsets:
 *
 *   lambda: (f64, u64, u8, placeBases, indices) => number | boolean
 *   kernel: (f64, u64, u8, placeBases, indices, outF64, outU64, outU8, sink) => void
 *   metric: (f64, u64, u8, placeCounts, placeOffsets) => number
 *
 * The full ABI is documented in `buffer-abi.mdx`.
 *
 * Emission works by symbolic evaluation: structural values (input tuples,
 * tokens, records, arrays) exist only at compile time; everything that
 * reaches the output is a scalar JS expression or a distribution constant.
 * `.map(...)` over token tuples is unrolled (arc weights are static).
 * Shapes the evaluator cannot scalarize return `null`; `compileHirArtifacts`
 * reports those as compile failures.
 *
 * Only emit from functions whose typecheck produced no errors: the emitter
 * relies on attribute/place validity established by `typecheckHir`.
 */
import { enumValueNamesOf } from "../tokens/type-policies";
import { foldHir } from "./analyze";
import { hirMetricStateName, walkHir } from "./hir";

import type { HirExpr, HirFunction, HirLetBinding } from "./hir";
import type {
  HirArcSlot,
  HirInputPlaceCount,
  HirKernelContext,
  HirLambdaContext,
  HirMetricContext,
  HirTokenElementInfo,
} from "./surface-context";

export type BufferProgram = {
  /** JS source of the emitted function (arrow expression). */
  source: string;
  /** Expected `indices.length` — engine-side sanity check. */
  inputSlotCount: number;
  /**
   * The places the program reads through the metrics it reads, in
   * emitted-ordinal order: the instantiation binds `__places[ordinal]` to
   * the frame's place index. Empty for a program that reads no metric.
   */
  placeNames: string[];
};

export type BufferKernelProgram = BufferProgram & {
  /** Expected staging byte length — engine-side sanity check. */
  outputByteCount: number;
};

export type BufferMetricProgram = {
  /** JS source of the emitted function (arrow expression). */
  source: string;
  /** Places referenced by the program, in emitted-ordinal order — the
   * instantiation binds `__places[ordinal] → frame place index`. */
  placeNames: string[];
};

/** Maximum tokens per arc slot we are willing to unroll `.map` over. */
const MAX_UNROLL = 16;

const RESERVED_NAMES = [
  "f64",
  "u64",
  "u8",
  "__pool",
  "__out",
  "__sink",
  "__places",
  "placeBases",
  "placeCounts",
  "placeOffsets",
  "indices",
  "inputCounts",
  "out",
  "distSink",
  "__params",
  "__dist",
  "Math",
  "Number",
  "RangeError",
  "TypeError",
  "Infinity",
  "NaN",
];

/** Internal bail signal: shape outside the buffer-ABI subset. */
class BailError extends Error {}

/**
 * The most parts one concatenation of token lists may hold. A list
 * concatenated with itself doubles its parts, so a few lines of code reach any
 * number of them.
 */
const maxConcatParts = 128;

/**
 * The most times one program may repeat a body. A map emits its body once for
 * each item and a reduce once for each part of its list, so ones written
 * inside one another multiply.
 */
const maxRepeats = 1024;

/** One place referenced by a metric program (registered ordinal + color). */
type MetricPlaceRef = {
  ordinal: number;
  elements: HirTokenElementInfo[];
};

/** A JS expression producing a number or boolean. */
type ScalarValue = { kind: "scalar"; code: string };

/** A JS expression producing a RuntimeDistribution (a hoisted const). */
type DistributionValue = { kind: "dist"; code: string };

/** A materialized scalar-or-distribution kernel output. */
type MixedOutputValue = { kind: "mixed"; code: string };

type Value =
  | ScalarValue
  | DistributionValue
  | MixedOutputValue
  /** `Uuid.generate()` / `Uuid.from(...)` — resolved by the engine sink. */
  | { kind: "uuidSentinel"; mode: "generate" | "from"; code: string }
  /** The lambda/kernel input object. */
  | { kind: "inputRecord" }
  /** A whole input arc slot's token tuple; `countCode` reads its `.count`. */
  | { kind: "tokens"; slot: HirArcSlot; countCode: string }
  /** One token; `baseCode` is a JS expression for its float base offset. */
  | { kind: "token"; baseCode: string; elements: HirTokenElementInfo[] }
  | { kind: "record"; fields: Map<string, Value> }
  | { kind: "array"; items: Value[] }
  /** The metric `state` parameter. */
  | { kind: "metricState" }
  /** `state.places` in a metric program. */
  | { kind: "placesRecord" }
  /** `state.places.<Name>` — `count`/`tokens` read through `__places`. */
  | ({ kind: "placeState" } & MetricPlaceRef)
  /** `state.places.<Name>.tokens` — a dynamically-sized token array. */
  | ({ kind: "placeTokens" } & MetricPlaceRef)
  /** `a.concat(b)` over place token arrays (parts in source order). */
  | { kind: "placeTokensConcat"; parts: MetricPlaceRef[] };

function isMixedOutputValue(
  value: Value,
): value is ScalarValue | DistributionValue | MixedOutputValue {
  return (
    value.kind === "scalar" || value.kind === "dist" || value.kind === "mixed"
  );
}

/** Token attributes in the shape the layout takes, which only reads their type. */
const toLayoutElements = (elements: readonly HirTokenElementInfo[]) =>
  elements.map((element, index) => ({ id: String(index), ...element }));

/**
 * An expression for the name of the enum value whose ordinal `ordinalCode`
 * reads: a chain of comparisons against constants, which allocates nothing.
 * An ordinal past the last value reads as the first, as the decoder does.
 */
function enumNameOfOrdinalCode(
  names: readonly string[],
  ordinalCode: string,
): string {
  const fallback = JSON.stringify(names[0] ?? "");
  const chain = names
    .slice(1)
    .map(
      (name, index) =>
        `${ordinalCode} === ${index + 1} ? ${JSON.stringify(name)} : `,
    )
    .join("");
  return `(${chain}${fallback})`;
}

/**
 * An expression for the ordinal of the enum value `valueCode` names. A
 * string literal resolves here, to a constant; anything else is compared at
 * run time, and a string that names no value of the enum throws.
 */
function enumOrdinalOfNameCode(
  attribute: string,
  names: readonly string[],
  valueCode: string,
): string {
  const failure = `(() => { throw new TypeError(${JSON.stringify(
    `\`${attribute}\` must be one of ${names
      .map((name) => JSON.stringify(name))
      .join(", ")}`,
  )}); })()`;
  let literal: unknown;
  try {
    literal = JSON.parse(valueCode);
  } catch {
    literal = undefined;
  }
  if (typeof literal === "string") {
    const ordinal = names.indexOf(literal);
    return ordinal === -1 ? failure : String(ordinal);
  }
  const chain = names
    .map(
      (name, ordinal) => `__name === ${JSON.stringify(name)} ? ${ordinal} : `,
    )
    .join("");
  return `((__name) => ${chain}${failure})(${valueCode})`;
}

function quoteKey(key: string): string {
  return JSON.stringify(key);
}

function emitNumber(value: number, raw: string): string {
  if (Number.isNaN(value)) {
    return "NaN";
  }
  if (Number(raw) === value) {
    return raw;
  }
  if (value === Infinity) {
    return "Infinity";
  }
  if (value === -Infinity) {
    return "-Infinity";
  }
  return String(value);
}

class NameAllocator {
  private readonly used: Set<string>;

  constructor(used: Iterable<string>) {
    this.used = new Set(used);
  }

  allocate(preferred: string): string {
    let name = preferred;
    let suffix = 2;
    while (this.used.has(name)) {
      name = `${preferred}_${suffix}`;
      suffix += 1;
    }
    this.used.add(name);
    return name;
  }
}

class BufferEmitter {
  /** Hoisted statements (consts, metric reduce loops), in evaluation order. */
  readonly lines: string[] = [];
  readonly names = new NameAllocator(RESERVED_NAMES);

  /** Metric-referenced place names in emitted-ordinal order. */
  readonly placeNames: string[] = [];
  private readonly metricPlaceByName: Map<
    string,
    { name: string; elements: HirTokenElementInfo[] }
  > | null;
  private readonly metricOrdinalByName = new Map<string, number>();
  /** The bodies the maps and reduces of this program have repeated so far. */
  private repeats = 0;

  constructor(
    readonly inputSlots: HirArcSlot[],
    metricContext: HirMetricContext | null = null,
    readonly inputCounts: HirInputPlaceCount[] = [],
  ) {
    this.metricPlaceByName = metricContext
      ? new Map(metricContext.places.map((place) => [place.name, place]))
      : null;
  }

  /** Resolves a place display name to its arc slot (last arc wins, matching
   * the runtime's object-key overwrite). */
  private slotForPlace(name: string): HirArcSlot | null {
    for (let index = this.inputSlots.length - 1; index >= 0; index -= 1) {
      if (this.inputSlots[index]!.name === name) {
        return this.inputSlots[index]!;
      }
    }
    return null;
  }

  /** `inputCounts[...]` read for an input place, or null when no input arc
   * connects a place of that name. */
  private inputCountCode(name: string): string | null {
    const entry = this.inputCounts.find((candidate) => candidate.name === name);
    return entry ? `inputCounts[${entry.arcIndex}]` : null;
  }

  /** Registers (on first reference) and returns the metric place ref for a
   * `state.places.<name>` access. Unknown names bail — typecheck already
   * errors on them, so this only guards mistyped programs. */
  private metricPlaceRef(name: string): MetricPlaceRef {
    const place = this.metricPlaceByName?.get(name);
    if (!place) {
      throw new BailError();
    }
    let ordinal = this.metricOrdinalByName.get(name);
    if (ordinal === undefined) {
      ordinal = this.placeNames.length;
      this.placeNames.push(name);
      this.metricOrdinalByName.set(name, ordinal);
    }
    return { ordinal, elements: place.elements };
  }

  /** `placeCounts[...]` read for one referenced place. */
  private metricCountCode(ordinal: number): string {
    return `placeCounts[__places[${ordinal}]]`;
  }

  /** Flattens a reduce/concat target into place parts; anything that is not
   * a place token array (or a concat of them) bails to the object path. */
  private concatParts(value: Value): MetricPlaceRef[] {
    if (value.kind === "placeTokens") {
      return [{ ordinal: value.ordinal, elements: value.elements }];
    }
    if (value.kind === "placeTokensConcat") {
      return value.parts;
    }
    throw new BailError();
  }

  /** Token layouts computed once per arc slot; byte offsets and strides are
   * baked into the emitted code as literal constants. */
  private readonly layoutBySlot = new Map<HirArcSlot, TokenSlotLayout>();

  private layoutOf(elements: readonly HirTokenElementInfo[]): TokenSlotLayout {
    return computeTokenSlotLayout(toLayoutElements(elements));
  }

  private slotLayout(slot: HirArcSlot): TokenSlotLayout {
    let layout = this.layoutBySlot.get(slot);
    if (!layout) {
      layout = this.layoutOf(slot.elements);
      this.layoutBySlot.set(slot, layout);
    }
    return layout;
  }

  /** Which `placeBases` entry an arc slot reads from (its arc index). */
  private placeBaseIndex(slot: HirArcSlot): number {
    return this.inputSlots.indexOf(slot);
  }

  private tokenOfSlot(slot: HirArcSlot, tokenIndex: number): Value {
    const stride = this.slotLayout(slot).strideBytes;
    const slotIndex = slot.slotStart + tokenIndex;
    const strideCode = stride === 0 ? "0" : `indices[${slotIndex}] * ${stride}`;
    return {
      kind: "token",
      baseCode: `placeBases[${this.placeBaseIndex(slot)}] + ${strideCode}`,
      elements: slot.elements,
    };
  }

  /**
   * Emits a read of one attribute from the packed token struct (format v2):
   * `baseCode` is the token's base BYTE offset within the token region;
   * field offsets come from `computeTokenSlotLayout`. real/integer are f64,
   * booleans u8 (0/1), strings u64 pool handles (resolved through `__pool`),
   * uuids two u64 lanes assembled into one bigint.
   */
  /** Public wrappers for the kernel emitter. */
  tokenValueOf(slot: HirArcSlot, tokenIndex: number): Value {
    return this.tokenOfSlot(slot, tokenIndex);
  }

  readTokenField(
    token: Extract<Value, { kind: "token" }>,
    field: string,
  ): Value | undefined {
    try {
      return this.readAttribute(token, field);
    } catch (error) {
      if (error instanceof BailError) {
        return undefined;
      }
      throw error;
    }
  }

  private readAttribute(
    token: Extract<Value, { kind: "token" }>,
    field: string,
  ): Value {
    const layout = this.layoutOf(token.elements);
    const layoutField = layout.fields.find(
      (candidate) => candidate.element.name === field,
    );
    if (!layoutField) {
      throw new BailError();
    }
    const byteOffset = layoutField.byteOffset;
    const base =
      byteOffset === 0 ? token.baseCode : `${token.baseCode} + ${byteOffset}`;
    switch (layoutField.kind) {
      case "f64": {
        const read = `f64[(${base}) >> 3]`;
        return {
          kind: "scalar",
          code:
            layoutField.element.type === "integer"
              ? `Math.round(${read})`
              : read,
        };
      }
      case "u8":
        return {
          kind: "scalar",
          code:
            layoutField.element.type === "enum"
              ? enumNameOfOrdinalCode(
                  enumValueNamesOf(layoutField.element),
                  `u8[${base}]`,
                )
              : `(u8[${base}] !== 0)`,
        };
      case "u64":
        return {
          kind: "scalar",
          code: `__pool.get(Number(u64[(${base}) >> 3]))`,
        };
      case "u64x2":
        return {
          kind: "scalar",
          code: `((u64[((${base}) >> 3) + 1] << 64n) | u64[(${base}) >> 3])`,
        };
    }
  }

  private scalar(value: Value): string {
    if (value.kind !== "scalar") {
      throw new BailError();
    }
    return value.code;
  }

  /** Counts `times` more bodies, and bails past the most a program may repeat. */
  private repeat(times: number): void {
    this.repeats += times;
    if (this.repeats > maxRepeats) {
      throw new BailError();
    }
  }

  eval(expr: HirExpr, env: Map<string, Value>): Value {
    switch (expr.kind) {
      case "numberLit":
        return { kind: "scalar", code: emitNumber(expr.value, expr.raw) };
      case "boolLit":
        return { kind: "scalar", code: expr.value ? "true" : "false" };
      case "stringLit":
        return { kind: "scalar", code: JSON.stringify(expr.value) };
      case "stringCall":
        return {
          kind: "scalar",
          code: `${this.scalar(this.eval(expr.target, env))}.${expr.fn}(${this.scalar(
            this.eval(expr.argument, env),
          )})`,
        };
      case "uuidGenerate":
        return { kind: "uuidSentinel", mode: "generate", code: "0" };
      case "uuidFrom":
        return {
          kind: "uuidSentinel",
          mode: "from",
          code: this.scalar(this.eval(expr.operand, env)),
        };
      case "constant":
        switch (expr.name) {
          case "PI":
            return { kind: "scalar", code: "Math.PI" };
          case "E":
            return { kind: "scalar", code: "Math.E" };
          case "Infinity":
            return { kind: "scalar", code: "Infinity" };
          case "NaN":
            return { kind: "scalar", code: "NaN" };
        }
        break;
      case "localRef": {
        const value = env.get(expr.name);
        if (!value) {
          throw new BailError();
        }
        return value;
      }
      case "paramRef":
        return { kind: "scalar", code: `__params[${quoteKey(expr.name)}]` };
      case "fieldAccess": {
        const target = this.eval(expr.target, env);
        if (target.kind === "inputRecord") {
          const slot = this.slotForPlace(expr.field);
          const countCode = this.inputCountCode(expr.field);
          if (countCode === null) {
            throw new BailError();
          }
          if (slot) {
            return { kind: "tokens", slot, countCode };
          }
          // A place that delivers no token values exposes `.count` alone.
          return {
            kind: "record",
            fields: new Map([["count", { kind: "scalar", code: countCode }]]),
          };
        }
        if (target.kind === "tokens" && expr.field === "count") {
          return { kind: "scalar", code: target.countCode };
        }
        if (target.kind === "metricState") {
          if (expr.field !== "places") {
            throw new BailError();
          }
          return { kind: "placesRecord" };
        }
        if (target.kind === "placesRecord") {
          return { kind: "placeState", ...this.metricPlaceRef(expr.field) };
        }
        if (target.kind === "placeState") {
          if (expr.field === "count") {
            return {
              kind: "scalar",
              code: this.metricCountCode(target.ordinal),
            };
          }
          if (expr.field === "tokens") {
            return {
              kind: "placeTokens",
              ordinal: target.ordinal,
              elements: target.elements,
            };
          }
          throw new BailError();
        }
        if (target.kind === "token") {
          return this.readAttribute(target, expr.field);
        }
        if (target.kind === "record") {
          const field = target.fields.get(expr.field);
          if (!field) {
            throw new BailError();
          }
          return field;
        }
        throw new BailError();
      }
      case "indexAccess": {
        const target = this.eval(expr.target, env);
        if (target.kind === "placeTokens") {
          // Metric token counts are dynamic. Preserve array-index semantics
          // instead of allowing an invalid index to read an adjacent place's
          // packed bytes.
          const indexCode = this.scalar(this.eval(expr.index, env));
          const index = this.names.allocate("__metricIndex");
          const count = this.metricCountCode(target.ordinal);
          const placeName = this.placeNames[target.ordinal] ?? "unknown";
          this.lines.push(`const ${index} = ${indexCode};`);
          this.lines.push(
            `if (!Number.isInteger(${index}) || ${index} < 0 || ${index} >= ${count}) throw new RangeError(${quoteKey(`Metric token index for place "${placeName}" is out of bounds`)});`,
          );
          const stride = this.layoutOf(target.elements).strideBytes;
          const strideCode = stride === 0 ? "0" : `(${index}) * ${stride}`;
          return {
            kind: "token",
            baseCode: `placeOffsets[__places[${target.ordinal}]] + ${strideCode}`,
            elements: target.elements,
          };
        }
        const index = foldHir(expr.index);
        if (index.kind !== "numberLit" || !Number.isInteger(index.value)) {
          // Dynamic transition-token indices would read unchecked memory.
          throw new BailError();
        }
        if (target.kind === "tokens") {
          if (index.value < 0 || index.value >= target.slot.tokenCount) {
            throw new BailError();
          }
          return this.tokenOfSlot(target.slot, index.value);
        }
        if (target.kind === "array") {
          const item = target.items[index.value];
          if (!item) {
            throw new BailError();
          }
          return item;
        }
        throw new BailError();
      }
      case "length": {
        const target = this.eval(expr.target, env);
        if (target.kind === "tokens") {
          return { kind: "scalar", code: String(target.slot.tokenCount) };
        }
        if (target.kind === "array") {
          return { kind: "scalar", code: String(target.items.length) };
        }
        if (target.kind === "placeTokens") {
          return { kind: "scalar", code: this.metricCountCode(target.ordinal) };
        }
        if (target.kind === "placeTokensConcat") {
          return {
            kind: "scalar",
            code: `(${target.parts
              .map((part) => this.metricCountCode(part.ordinal))
              .join(" + ")})`,
          };
        }
        throw new BailError();
      }
      case "unary":
        return {
          kind: "scalar",
          code: `(${expr.op}${this.scalar(this.eval(expr.operand, env))})`,
        };
      case "binary": {
        const op =
          expr.op === "==" ? "===" : expr.op === "!=" ? "!==" : expr.op;
        const left = this.scalar(this.eval(expr.left, env));
        const rightMark = this.lines.length;
        const right = this.scalar(this.eval(expr.right, env));
        const rightLines = this.lines.splice(rightMark);

        // The right operand can emit prerequisite statements (for example a
        // dynamic metric-token index guard). Preserve short-circuiting by
        // keeping those statements inside the branch that evaluates it.
        if ((op === "&&" || op === "||") && rightLines.length > 0) {
          const leftResult = this.names.allocate("__left");
          const result = this.names.allocate("__shortCircuit");
          const evaluatesRight = op === "&&" ? leftResult : `!(${leftResult})`;
          this.lines.push(
            `const ${leftResult} = ${left};`,
            `let ${result};`,
            `if (${evaluatesRight}) {`,
            ...rightLines.map((line) => `  ${line}`),
            `  ${result} = ${right};`,
            `} else {`,
            `  ${result} = ${leftResult};`,
            `}`,
          );
          return { kind: "scalar", code: result };
        }
        // Every other operator evaluates both operands, the left one first.
        // Where the right one emits statements, the left one is computed
        // into a constant before them, so that it comes first.
        let first = left;
        if (rightLines.length > 0) {
          first = this.names.allocate("__left");
          this.lines.push(`const ${first} = ${left};`, ...rightLines);
        }
        // JavaScript takes no unary minus straight before `**`, so a negative
        // number as the base is written in parentheses.
        const base =
          op === "**" && first.startsWith("-") ? `(${first})` : first;
        return {
          kind: "scalar",
          code: `(${base} ${op} ${right})`,
        };
      }
      case "cond": {
        const condition = this.scalar(this.eval(expr.condition, env));
        const thenMark = this.lines.length;
        const thenValue = this.eval(expr.thenBranch, env);
        const thenLines = this.lines.splice(thenMark);
        const elseMark = this.lines.length;
        const elseValue = this.eval(expr.elseBranch, env);
        const elseLines = this.lines.splice(elseMark);
        if (
          (thenValue.kind === "scalar" && elseValue.kind === "scalar") ||
          (thenValue.kind === "dist" && elseValue.kind === "dist")
        ) {
          if (thenLines.length === 0 && elseLines.length === 0) {
            return {
              kind: thenValue.kind,
              code: `(${condition} ? ${thenValue.code} : ${elseValue.code})`,
            };
          }

          // Some expressions emit prerequisite statements (metric reduce loops,
          // dynamic-index guards). Keep those statements inside the branch that
          // owns them so an untaken branch cannot do work or throw.
          const result = this.names.allocate("__conditional");
          this.lines.push(
            `let ${result};`,
            `if (${condition}) {`,
            ...thenLines.map((line) => `  ${line}`),
            `  ${result} = ${thenValue.code};`,
            `} else {`,
            ...elseLines.map((line) => `  ${line}`),
            `  ${result} = ${elseValue.code};`,
            `}`,
          );
          return { kind: thenValue.kind, code: result };
        }
        if (isMixedOutputValue(thenValue) && isMixedOutputValue(elseValue)) {
          const result = this.names.allocate("__conditionalValue");
          this.lines.push(
            `let ${result};`,
            `if (${condition}) {`,
            ...thenLines.map((line) => `  ${line}`),
            `  ${result} = ${thenValue.code};`,
            `} else {`,
            ...elseLines.map((line) => `  ${line}`),
            `  ${result} = ${elseValue.code};`,
            `}`,
          );
          return { kind: "mixed", code: result };
        }
        // Structural conditionals (records/tuples) stay on the object path.
        throw new BailError();
      }
      case "let": {
        const scoped = new Map(env);
        for (const binding of expr.bindings) {
          const value = this.eval(binding.value, scoped);
          scoped.set(binding.name, this.hoist(binding.name, value));
        }
        return this.eval(expr.body, scoped);
      }
      case "mathCall": {
        const args = expr.args.map((argument) =>
          this.scalar(this.eval(argument, env)),
        );
        return { kind: "scalar", code: `Math.${expr.fn}(${args.join(", ")})` };
      }
      case "recordLit": {
        const fields = new Map<string, Value>();
        for (const entry of expr.entries) {
          fields.set(entry.key, this.eval(entry.value, env));
        }
        return { kind: "record", fields };
      }
      case "arrayLit":
        return {
          kind: "array",
          items: expr.elements.map((element) => this.eval(element, env)),
        };
      case "arrayMap": {
        const target = this.eval(expr.target, env);
        let items: Value[];
        if (target.kind === "tokens") {
          if (target.slot.tokenCount > MAX_UNROLL) {
            throw new BailError();
          }
          items = Array.from({ length: target.slot.tokenCount }, (_, index) =>
            this.tokenOfSlot(target.slot, index),
          );
        } else if (target.kind === "array") {
          if (target.items.length > MAX_UNROLL) {
            throw new BailError();
          }
          items = target.items;
        } else {
          throw new BailError();
        }
        this.repeat(items.length);
        return {
          kind: "array",
          items: items.map((item, index) => {
            const scoped = new Map(env);
            scoped.set(expr.param.name, item);
            if (expr.indexParam) {
              scoped.set(expr.indexParam.name, {
                kind: "scalar",
                code: String(index),
              });
            }
            return this.eval(expr.body, scoped);
          }),
        };
      }
      case "arrayReduce":
        return this.evalReduce(expr, env);
      case "arrayConcat": {
        const left = this.eval(expr.left, env);
        const right = this.eval(expr.right, env);
        const leftParts = this.concatParts(left);
        const rightParts = this.concatParts(right);
        if (leftParts.length + rightParts.length > maxConcatParts) {
          throw new BailError();
        }
        return {
          kind: "placeTokensConcat",
          parts: [...leftParts, ...rightParts],
        };
      }
      case "distribution": {
        const args = expr.args.map((argument) =>
          this.scalar(this.eval(argument, env)),
        );
        // Always hoisted to a const: object identity is what makes several
        // sinks share one draw at sampling time.
        const name = this.names.allocate("__d");
        this.lines.push(
          `const ${name} = __dist.${expr.dist}(${args.join(", ")});`,
        );
        return { kind: "dist", code: name };
      }
      case "distributionMap": {
        const base = this.eval(expr.base, env);
        if (base.kind !== "dist") {
          throw new BailError();
        }
        const paramName = this.names.allocate(expr.param.name);
        const scoped = new Map(env);
        scoped.set(expr.param.name, { kind: "scalar", code: paramName });
        const body = this.evalCallbackBody(expr.body, scoped);
        const name = this.names.allocate("__d");
        this.lines.push(
          `const ${name} = __dist.map(${base.code}, (${paramName}) => ${body});`,
        );
        return { kind: "dist", code: name };
      }
    }
    throw new BailError();
  }

  /**
   * Emits a `.reduce(...)` over place token arrays (metric surface) as
   * sequential loops sharing one accumulator — token counts are dynamic, so
   * unrolling is impossible. A reduce over a concat emits one loop per part;
   * when the index parameter is used, a global running index continues
   * across parts.
   *
   * A reduce nested inside a `cond` branch is captured by the conditional
   * emitter and runs only when that branch is selected.
   */
  private evalReduce(
    expr: Extract<HirExpr, { kind: "arrayReduce" }>,
    env: Map<string, Value>,
  ): Value {
    const target = this.eval(expr.target, env);
    const parts = this.concatParts(target);
    this.repeat(parts.length);
    const initial = this.scalar(this.eval(expr.initial, env));

    const accName = this.names.allocate(expr.accParam.name);
    this.lines.push(`let ${accName} = ${initial};`);
    let indexName: string | null = null;
    if (expr.indexParam) {
      indexName = this.names.allocate(expr.indexParam.name);
      this.lines.push(`let ${indexName} = 0;`);
    }

    for (const part of parts) {
      const stride = this.layoutOf(part.elements).strideBytes;
      const countName = this.names.allocate("__n");
      const baseName = this.names.allocate("__b");
      const iterName = this.names.allocate("__i");

      const scoped = new Map(env);
      scoped.set(expr.accParam.name, { kind: "scalar", code: accName });
      scoped.set(expr.param.name, {
        kind: "token",
        baseCode:
          stride === 0 ? baseName : `${baseName} + ${iterName} * ${stride}`,
        elements: part.elements,
      });
      if (expr.indexParam && indexName) {
        scoped.set(expr.indexParam.name, { kind: "scalar", code: indexName });
      }

      // Body `const` bindings (and nested reduce loops) evaluated after this
      // mark belong inside the per-iteration loop body.
      const mark = this.lines.length;
      const body = this.scalar(this.eval(expr.body, scoped));
      const bodyLines = this.lines.splice(mark);

      this.lines.push(
        `{ const ${countName} = ${this.metricCountCode(part.ordinal)}; const ${baseName} = placeOffsets[__places[${part.ordinal}]];`,
        `  for (let ${iterName} = 0; ${iterName} < ${countName}; ${iterName}++) {`,
        ...bodyLines.map((line) => `    ${line}`),
        `    ${accName} = ${body};`,
        ...(indexName ? [`    ${indexName} += 1;`] : []),
        `  }`,
        `}`,
      );
    }

    return { kind: "scalar", code: accName };
  }

  /**
   * Evaluates a distribution-map callback body to a self-contained JS body
   * (its `let` bindings must stay inside the callback, not hoisted).
   */
  private evalCallbackBody(expr: HirExpr, env: Map<string, Value>): string {
    if (expr.kind !== "let") {
      return `(${this.scalar(this.eval(expr, env))})`;
    }
    const statements: string[] = [];
    const scoped = new Map(env);
    for (const binding of expr.bindings) {
      const value = this.eval(binding.value, scoped);
      if (value.kind !== "scalar") {
        throw new BailError();
      }
      const name = this.names.allocate(binding.name);
      statements.push(`const ${name} = ${value.code};`);
      scoped.set(binding.name, { kind: "scalar", code: name });
    }
    statements.push(`return ${this.scalar(this.eval(expr.body, scoped))};`);
    return `{ ${statements.join(" ")} }`;
  }

  /** Binds a `const`: scalars and distributions become hoisted consts (so
   * they evaluate once); structural values stay symbolic. */
  hoist(name: string, value: Value): Value {
    if (value.kind === "scalar") {
      const jsName = this.names.allocate(name);
      this.lines.push(`const ${jsName} = ${value.code};`);
      return { kind: "scalar", code: jsName };
    }
    if (value.kind === "dist") {
      // Distribution constructions are already hoisted consts; a `cond` of
      // two dists is cheap to re-evaluate but must keep identity — hoist it.
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value.code)) {
        const jsName = this.names.allocate(name);
        this.lines.push(`const ${jsName} = ${value.code};`);
        return { kind: "dist", code: jsName };
      }
      return value;
    }
    return value;
  }
}

/**
 * The names a lambda or kernel starts with: its input, and the net as the
 * metrics it reads see it (see `link-metrics.ts`). A function that reads a
 * metric never has its input under `state`: the linker gives that parameter
 * another name. The input wins in a function that reads none.
 */
function initialEnv(fn: HirFunction): Map<string, Value> {
  const env = new Map<string, Value>();
  env.set(hirMetricStateName, { kind: "metricState" });
  const tokensParam = fn.params[0];
  if (tokensParam) {
    env.set(tokensParam.name, { kind: "inputRecord" });
  }
  return env;
}

function slotCount(inputSlots: HirArcSlot[]): number {
  return inputSlots.reduce((sum, slot) => sum + slot.tokenCount, 0);
}

/**
 * Emits a buffer-ABI lambda:
 *
 *   (f64, u64, u8, placeBases, indices, inputCounts, placeCounts, placeOffsets) => number | boolean
 *
 * Reads `__params` for model parameters (bound at instantiation). The last
 * two arguments are the frame's dense per-place counts and byte offsets,
 * read only by the metrics the lambda reads, through `__places`. Returns
 * `null` when the function shape cannot be scalarized.
 */
export function emitBufferLambdaJs(
  fn: HirFunction,
  context: HirLambdaContext,
): BufferProgram | null {
  try {
    const emitter = new BufferEmitter(
      context.inputSlots,
      context.metricContext ?? null,
      context.inputCounts,
    );
    const result = emitter.eval(foldHir(fn.body), initialEnv(fn));
    if (result.kind !== "scalar") {
      return null;
    }
    const source = [
      `(f64, u64, u8, placeBases, indices, inputCounts, placeCounts, placeOffsets) => {`,
      ...emitter.lines.map((line) => `  ${line}`),
      `  return ${result.code};`,
      `}`,
    ].join("\n");
    return {
      source,
      inputSlotCount: slotCount(context.inputSlots),
      placeNames: emitter.placeNames,
    };
  } catch (error) {
    if (error instanceof BailError) {
      return null;
    }
    throw error;
  }
}

/**
 * Emits a buffer-ABI kernel (token format v2):
 *
 *   (f64, u64, u8, placeBases, indices, outF64, outU64, outU8, sink, inputCounts, placeCounts, placeOffsets) => void
 *
 * Output attributes are written into per-transition staging bytes at
 * compile-time-constant offsets (colored output arcs place-major, tokens
 * back-to-back with baked strides). Values that consume the seeded RNG —
 * distributions, generated/converted UUIDs — are deferred through
 * `sink(kind, index, payload)`, and the emitted calls follow (arc, token,
 * element-declaration) order so the engine reproduces the exact RNG stream
 * by processing them in call order. String attributes intern through
 * `__pool` inline. Returns `null` for shapes that don't scalarize (which
 * `compileHirArtifacts` reports as a compile failure — there is no other
 * program).
 */
export function emitBufferKernelJs(
  fn: HirFunction,
  context: HirKernelContext,
): BufferKernelProgram | null {
  try {
    const emitter = new BufferEmitter(
      context.inputSlots,
      context.metricContext ?? null,
      context.inputCounts,
    );
    const result = emitter.eval(foldHir(fn.body), initialEnv(fn));
    if (result.kind !== "record") {
      return null;
    }

    const writes: string[] = [];
    let byteBase = 0;

    for (const slot of context.outputSlots) {
      const layout = computeTokenSlotLayout(toLayoutElements(slot.elements));
      const entry = result.fields.get(slot.name);
      if (!entry) {
        return null;
      }

      // Resolve the entry to one token Value per output slot position.
      let tokens: Value[];
      if (entry.kind === "array") {
        tokens = entry.items;
      } else if (entry.kind === "tokens") {
        // Whole input tuple forwarded to an output place.
        if (entry.slot.tokenCount !== slot.tokenCount) {
          return null;
        }
        tokens = Array.from({ length: entry.slot.tokenCount }, (_, index) =>
          emitter.tokenValueOf(entry.slot, index),
        );
      } else {
        return null;
      }
      if (tokens.length !== slot.tokenCount) {
        return null;
      }

      /* eslint-disable no-bitwise -- `at >> 3` converts compile-time-constant
         byte offsets of 8-aligned fields to 64-bit lane indices */
      for (const [tokenIndex, token] of tokens.entries()) {
        const tokenBase = byteBase + tokenIndex * layout.strideBytes;
        // Element declaration order — this is the engine's RNG order.
        for (const element of slot.elements) {
          const field = layout.fields.find(
            (candidate) => candidate.element.name === element.name,
          )!;
          const at = tokenBase + field.byteOffset;

          let value: Value | undefined;
          if (token.kind === "record") {
            value = token.fields.get(element.name);
          } else if (token.kind === "token") {
            value = emitter.readTokenField(token, element.name);
          } else {
            return null;
          }

          // Omitted uuid attributes auto-generate from the seeded RNG.
          if (value === undefined) {
            if (element.type === "uuid") {
              writes.push(`__sink("generate", ${at >> 3}, 0);`);
              continue;
            }
            return null;
          }

          if (value.kind === "mixed") {
            if (element.type !== "real") {
              return null;
            }
            writes.push(
              `if (typeof ${value.code} === "number") {`,
              `  outF64[${at >> 3}] = ${value.code};`,
              `} else if (${value.code} !== null && typeof ${value.code} === "object" && ${value.code}.__brand === "distribution") {`,
              `  __sink("dist", ${at >> 3}, ${value.code});`,
              `} else {`,
              `  throw new TypeError("Conditional real kernel outputs must produce a number or Distribution");`,
              `}`,
            );
            continue;
          }
          if (value.kind === "dist") {
            if (element.type !== "real") {
              return null;
            }
            writes.push(`__sink("dist", ${at >> 3}, ${value.code});`);
            continue;
          }
          if (value.kind === "uuidSentinel") {
            writes.push(
              value.mode === "generate"
                ? `__sink("generate", ${at >> 3}, 0);`
                : `__sink("from", ${at >> 3}, ${value.code});`,
            );
            continue;
          }
          if (value.kind !== "scalar") {
            return null;
          }

          switch (element.type) {
            case "real":
              writes.push(`outF64[${at >> 3}] = ${value.code};`);
              break;
            case "integer":
              writes.push(`outF64[${at >> 3}] = Math.round(${value.code});`);
              break;
            case "boolean":
              writes.push(`outU8[${at}] = (${value.code}) ? 1 : 0;`);
              break;
            case "enum":
              writes.push(
                `outU8[${at}] = ${enumOrdinalOfNameCode(
                  element.name,
                  enumValueNamesOf(element),
                  value.code,
                )};`,
              );
              break;
            case "string":
              writes.push(
                `outU64[${at >> 3}] = BigInt(__pool.intern(${value.code}));`,
              );
              break;
            case "uuid":
              // A uuid-typed scalar is a bigint (copied from an input token)
              // or a string (converted deterministically) — defer strings.
              writes.push(`__sink("from", ${at >> 3}, ${value.code});`);
              break;
          }
        }
      }
      /* eslint-enable no-bitwise */

      byteBase += slot.tokenCount * layout.strideBytes;
    }

    const source = [
      `(f64, u64, u8, placeBases, indices, outF64, outU64, outU8, __sink, inputCounts, placeCounts, placeOffsets) => {`,
      ...emitter.lines.map((line) => `  ${line}`),
      ...writes.map((line) => `  ${line}`),
      `}`,
    ].join("\n");
    return {
      source,
      inputSlotCount: slotCount(context.inputSlots),
      outputByteCount: byteBase,
      placeNames: emitter.placeNames,
    };
  } catch (error) {
    if (error instanceof BailError) {
      return null;
    }
    throw error;
  }
}

/**
 * Emits a buffer-ABI metric program (token format v2):
 *
 *   (f64, u64, u8, placeCounts, placeOffsets) => number
 *
 * - `f64`/`u64`/`u8` — shared views over the frame's token byte region.
 * - `placeCounts`/`placeOffsets` — the frame's dense per-place token counts
 *   and byte offsets (Monte-Carlo frame buffer / engine frame fields).
 * - `__places` (instantiation-bound `Int32Array`) maps each emitted place
 *   ordinal (see `placeNames`) to its frame place index; `__pool` resolves
 *   interned string attributes.
 *
 * `state.places.<Name>.count` reads compile to `placeCounts` lookups;
 * `.tokens` accesses index the packed token structs at compile-time-constant
 * strides/offsets; `.reduce(...)` over token arrays (or `.concat(...)`s of
 * them) compiles to loops since counts are dynamic. Returns `null` for
 * shapes that don't scalarize — `compileHirArtifacts` reports those as
 * compile failures (there is no other metric program).
 */
export function emitBufferMetricJs(
  fn: HirFunction,
  context: HirMetricContext,
): BufferMetricProgram | null {
  const stateParam = fn.params[0];
  if (!stateParam) {
    return null;
  }
  try {
    const emitter = new BufferEmitter([], context);
    const env = new Map<string, Value>();
    env.set(stateParam.name, { kind: "metricState" });
    const result = emitter.eval(foldHir(fn.body), env);
    if (result.kind !== "scalar") {
      return null;
    }
    const source = [
      `(f64, u64, u8, placeCounts, placeOffsets) => {`,
      ...emitter.lines.map((line) => `  ${line}`),
      `  return ${result.code};`,
      `}`,
    ].join("\n");
    return { source, placeNames: emitter.placeNames };
  } catch (error) {
    if (error instanceof BailError) {
      return null;
    }
    throw error;
  }
}

/** Whether `expr` reads any of `names` (over-approximate: shadowing counts). */
function referencesLocal(expr: HirExpr, names: ReadonlySet<string>): boolean {
  let found = false;
  walkHir(expr, (node) => {
    if (node.kind === "localRef" && names.has(node.name)) {
      found = true;
    }
  });
  return found;
}

/** Peels nested `let`s into one binding list over the innermost body. */
function flattenLets(expr: HirExpr): {
  bindings: HirLetBinding[];
  body: HirExpr;
} {
  const bindings: HirLetBinding[] = [];
  let body = expr;
  while (body.kind === "let") {
    bindings.push(...body.bindings);
    body = body.body;
  }
  return { bindings, body };
}

/**
 * Compiles a dynamics function to the buffer-native v2 shape:
 *
 *   (placeBytes: Uint8Array, numberOfTokens) => Float64Array
 *
 * Reads token attributes at packed-struct byte offsets through views created
 * once per call; derivatives are written flat as `numberOfTokens × realField`
 * in layout field order (matching `TokenSlotLayout.realFieldF64Offsets`).
 * References `__params` / `__pool`, bound at instantiation.
 *
 * The program is `arity` nested loops over token indices `i0 < i1 < …`, the
 * body's result records added into `out` (`+=`) for the tokens of each
 * combination, so the place's derivative is the sum over every combination.
 * Arity 1 is one loop over the tokens. Bindings that read no token are
 * hoisted out of the loops; the rest are evaluated once per combination.
 *
 * The body must be one derivative record (arity 1) or an array literal of
 * `arity` records, possibly under `const` bindings. The engines have no
 * interpreter for other shapes, so anything else is `null`, a compile
 * failure, like every other surface.
 */
export function emitBufferDynamicsJs(
  fn: HirFunction,
  elements: readonly HirTokenElementInfo[],
  arity: number,
): string | null {
  const tokensParam = fn.params[0];
  if (!tokensParam || !Number.isInteger(arity) || arity < 1) {
    return null;
  }
  const layout = computeTokenSlotLayout(toLayoutElements(elements));
  const realFields = layout.fields.filter(
    (field) => field.element.type === "real",
  );
  if (realFields.length === 0) {
    return null;
  }

  const { bindings, body } = flattenLets(foldHir(fn.body));
  const records =
    arity === 1
      ? body.kind === "recordLit"
        ? [body]
        : null
      : body.kind === "arrayLit" && body.elements.length === arity
        ? body.elements.map((element) =>
            element.kind === "recordLit" ? element : null,
          )
        : null;
  if (!records || records.some((record) => record === null)) {
    return null;
  }

  try {
    const emitter = new BufferEmitter([]);
    const indexNames = Array.from({ length: arity }, (_, position) =>
      emitter.names.allocate(`__i${position}`),
    );
    const baseNames = Array.from({ length: arity }, (_, position) =>
      emitter.names.allocate(`__b${position}`),
    );
    const env = new Map<string, Value>();
    env.set(tokensParam.name, {
      kind: "array",
      items: baseNames.map((baseCode) => ({
        kind: "token",
        baseCode,
        elements: [...elements],
      })),
    });

    const tokenDependent = new Set([tokensParam.name]);
    const hoisted: string[] = [];
    const perCombination: string[] = [];
    for (const binding of bindings) {
      const dependent = referencesLocal(binding.value, tokenDependent);
      if (dependent) {
        tokenDependent.add(binding.name);
      }
      emitter.lines.length = 0;
      env.set(
        binding.name,
        emitter.hoist(binding.name, emitter.eval(binding.value, env)),
      );
      (dependent ? perCombination : hoisted).push(...emitter.lines);
    }
    emitter.lines.length = 0;

    const writes: string[] = [];
    for (const [position, record] of records.entries()) {
      for (const [fieldIndex, field] of realFields.entries()) {
        const entry = record!.entries.find(
          (candidate) => candidate.key === field.element.name,
        );
        // A real attribute without a derivative contributes nothing.
        if (!entry) {
          continue;
        }
        const value = emitter.eval(entry.value, env);
        if (value.kind !== "scalar") {
          throw new BailError();
        }
        writes.push(
          `out[${indexNames[position]} * ${realFields.length} + ${fieldIndex}] += ${value.code};`,
        );
      }
    }
    perCombination.push(...emitter.lines);

    const indent = (depth: number): string => "  ".repeat(depth);
    const loopLines: string[] = [];
    for (const [position, indexName] of indexNames.entries()) {
      const start = position === 0 ? "0" : `${indexNames[position - 1]} + 1`;
      // Each loop stops where the tokens after it no longer fill the
      // combination, so a place with fewer tokens than the arity runs none.
      const stillToPick = arity - 1 - position;
      const end =
        stillToPick === 0
          ? "numberOfTokens"
          : `numberOfTokens - ${stillToPick}`;
      loopLines.push(
        `${indent(position + 1)}for (let ${indexName} = ${start}; ${indexName} < ${end}; ${indexName}++) {`,
        `${indent(position + 2)}const ${baseNames[position]} = ${indexName} * ${layout.strideBytes};`,
      );
    }
    const bodyIndent = indent(arity + 1);
    const closing = indexNames.map(
      (_, position) => `${indent(arity - position)}}`,
    );

    return [
      `(placeBytes, numberOfTokens) => {`,
      `  "use strict";`,
      `  const f64 = new Float64Array(placeBytes.buffer, placeBytes.byteOffset, placeBytes.byteLength >> 3);`,
      `  const u64 = new BigUint64Array(placeBytes.buffer, placeBytes.byteOffset, placeBytes.byteLength >> 3);`,
      `  const u8 = placeBytes;`,
      ...hoisted.map((line) => `  ${line}`),
      `  const out = new Float64Array(numberOfTokens * ${realFields.length});`,
      ...loopLines,
      ...perCombination.map((line) => `${bodyIndent}${line}`),
      ...writes.map((line) => `${bodyIndent}${line}`),
      ...closing,
      `  return out;`,
      `}`,
    ].join("\n");
  } catch (error) {
    if (error instanceof BailError) {
      return null;
    }
    throw error;
  }
}
