import type { HirExpr, HirFunction } from "@hashintel/petrinaut-core/hir";

/**
 * A rate in the one form Zeroth's net library takes: a positive constant
 * times the token counts of places, each place once.
 */
export type MassActionRate = {
  /** The constant's value, with the parameters replaced by their values. */
  constant: number;
  /** The constant as a Python expression over the parameters' names. */
  constantSource: string;
  /** The names of the places whose counts scale the rate, as the code wrote them. */
  placeNames: readonly string[];
};

export type RateReading =
  | { ok: true; rate: MassActionRate }
  /** `reason` completes "Its rate …" as a sentence for a user. */
  | { ok: false; reason: string };

/** A product read so far: a constant, and the places whose counts multiply it. */
type Product = {
  value: number;
  /** `null` while the product has no constant part of its own. */
  source: string | null;
  /** Whether `source` binds tighter than `*` and `/`, and needs no parentheses. */
  atomic: boolean;
  placeNames: readonly string[];
};

/** Thrown inside {@link readProduct} with the reason the rate has no Zeroth form. */
class UnreadableRate extends Error {}

const constantValues: Record<string, number> = {
  PI: Math.PI,
  E: Math.E,
  Infinity: Number.POSITIVE_INFINITY,
  NaN: Number.NaN,
};

const number = (value: number, source: string): Product => ({
  value,
  source,
  atomic: true,
  placeNames: [],
});

const parenthesised = (product: Product): string =>
  product.atomic ? (product.source ?? "1") : `(${product.source ?? "1"})`;

/** Whether `expression` is `input.<Place>.count`, and for which place. */
const countedPlace = (expression: HirExpr): string | null =>
  expression.kind === "fieldAccess" &&
  expression.field === "count" &&
  expression.target.kind === "fieldAccess" &&
  expression.target.target.kind === "localRef" &&
  expression.target.target.name === "input"
    ? expression.target.field
    : null;

const readProduct = (
  expression: HirExpr,
  parameters: Readonly<Record<string, number>>,
  parameterSources: Readonly<Record<string, string>>,
  locals: ReadonlyMap<string, Product>,
): Product => {
  const read = (inner: HirExpr) =>
    readProduct(inner, parameters, parameterSources, locals);
  /** A side of a sum, which Zeroth cannot scale by a count. */
  const constant = (inner: HirExpr): Product => {
    const product = read(inner);
    if (product.placeNames.length > 0) {
      throw new UnreadableRate(
        "adds or subtracts a token count, and Zeroth takes a constant times token counts",
      );
    }
    return product;
  };

  const place = countedPlace(expression);
  if (place !== null) {
    return { value: 1, source: null, atomic: true, placeNames: [place] };
  }

  switch (expression.kind) {
    case "numberLit":
      return number(expression.value, String(expression.value));
    case "constant":
      return number(
        constantValues[expression.name] ?? Number.NaN,
        String(constantValues[expression.name]),
      );
    case "paramRef": {
      const value = parameters[expression.name];
      const source = parameterSources[expression.name];
      if (value === undefined || source === undefined) {
        throw new UnreadableRate(
          `reads the parameter ${expression.name}, which has no numeric value`,
        );
      }
      return number(value, source);
    }
    case "localRef": {
      const local = locals.get(expression.name);
      if (!local) {
        throw new UnreadableRate(
          `reads ${expression.name}, which is not a number`,
        );
      }
      return local;
    }
    case "let": {
      const scope = new Map(locals);
      for (const binding of expression.bindings) {
        scope.set(
          binding.name,
          readProduct(binding.value, parameters, parameterSources, scope),
        );
      }
      return readProduct(expression.body, parameters, parameterSources, scope);
    }
    case "unary": {
      if (expression.op === "!") {
        break;
      }
      const operand = constant(expression.operand);
      return expression.op === "+"
        ? operand
        : {
            ...operand,
            value: -operand.value,
            source: `-${parenthesised(operand)}`,
            atomic: false,
          };
    }
    case "binary": {
      const { op } = expression;
      if (op === "*") {
        const left = read(expression.left);
        const right = read(expression.right);
        const sources = [left, right].filter((side) => side.source !== null);
        const [only] = sources;
        return {
          value: left.value * right.value,
          source:
            sources.length === 2
              ? `${parenthesised(left)} * ${parenthesised(right)}`
              : (only?.source ?? null),
          atomic: sources.length === 2 ? false : (only?.atomic ?? true),
          placeNames: [...left.placeNames, ...right.placeNames],
        };
      }
      if (op === "/") {
        const left = read(expression.left);
        const right = read(expression.right);
        if (right.placeNames.length > 0) {
          throw new UnreadableRate(
            "divides by a token count, and Zeroth takes a constant times token counts",
          );
        }
        return {
          value: left.value / right.value,
          source: `${parenthesised(left)} / ${parenthesised(right)}`,
          atomic: false,
          placeNames: left.placeNames,
        };
      }
      if (op === "+" || op === "-") {
        const left = constant(expression.left);
        const right = constant(expression.right);
        return {
          value:
            op === "+" ? left.value + right.value : left.value - right.value,
          source: `${left.source ?? "1"} ${op} ${
            op === "-" ? parenthesised(right) : (right.source ?? "1")
          }`,
          atomic: false,
          placeNames: [],
        };
      }
      break;
    }
    default:
      break;
  }
  throw new UnreadableRate(
    "is not a constant times token counts, the one form Zeroth takes",
  );
};

/**
 * Reads the lowered rate of a stochastic transition as a constant times token
 * counts. `parameters` holds each numeric parameter's value by name, and
 * `parameterSources` the Python name it is written as.
 */
export const readMassActionRate = (
  lambda: HirFunction,
  parameters: Readonly<Record<string, number>>,
  parameterSources: Readonly<Record<string, string>>,
): RateReading => {
  try {
    const product = readProduct(
      lambda.body,
      parameters,
      parameterSources,
      new Map(),
    );
    const repeated = product.placeNames.find(
      (name, index) => product.placeNames.indexOf(name) !== index,
    );
    if (repeated !== undefined) {
      return {
        ok: false,
        reason: `multiplies by the count of ${repeated} more than once, and Zeroth scales a rate by each place once`,
      };
    }
    if (!Number.isFinite(product.value) || product.value <= 0) {
      return {
        ok: false,
        reason: `has the constant ${product.value}, and Zeroth takes a positive number`,
      };
    }
    return {
      ok: true,
      rate: {
        constant: product.value,
        constantSource: product.source ?? "1",
        placeNames: product.placeNames,
      },
    };
  } catch (error) {
    if (error instanceof UnreadableRate) {
      return { ok: false, reason: error.message };
    }
    throw error;
  }
};
