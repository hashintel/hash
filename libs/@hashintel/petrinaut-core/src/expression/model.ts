import type { ExpressionDialect } from "./syntax";

/** One token, as the values of its attributes by their names. */
export type TokenValues = Readonly<Record<string, number | boolean>>;

/**
 * What an expression is written against: the names of a model, each with the
 * value it has where one is known. A name is looked up among the places
 * first, then the parameters, then the metrics.
 *
 * The name of a place, of a parameter (`variableName`), of a metric and of a
 * token attribute is what a text writes to read it: for a net, its id.
 */
export type ExpressionModel = {
  places: readonly {
    name: string;
    /** What each of its tokens carries. None for a place with no token type. */
    attributes?: readonly { name: string; type: "number" | "boolean" }[];
    /** Its tokens, where they are known one by one. */
    tokens?: readonly TokenValues[] | null;
    /** How many tokens it holds, where the tokens themselves are not given. */
    count?: number | null;
  }[];
  parameters: readonly { variableName: string; value?: number | null }[];
  /**
   * Every metric of the model. `expression` is null for one written in
   * TypeScript, and `dialect` is how the expression is written: `formula`
   * where it is not said.
   */
  metrics: readonly {
    name: string;
    expression: string | null;
    dialect?: ExpressionDialect;
  }[];
};

/**
 * What the expression is for. A metric is a number at one instant, and
 * `self` names the metric being written so it cannot read itself. A
 * constraint is a condition, which may read a whole run.
 */
export type ExpressionTarget =
  | { kind: "metric"; self?: string }
  | { kind: "constraint" };

export type ReferenceTarget =
  | "place"
  | "parameter"
  | "metric"
  /** A value named by a `let` around the name. */
  | "local"
  /** The result so far in a REDUCE. */
  | "accumulator"
  | "unknown";

/** What a name of the model stands for. */
export const resolveName = (
  model: ExpressionModel,
  name: string,
): "place" | "parameter" | "metric" | "unknown" => {
  if (model.places.some((place) => place.name === name)) {
    return "place";
  }
  if (model.parameters.some((parameter) => parameter.variableName === name)) {
    return "parameter";
  }
  return model.metrics.some((metric) => metric.name === name)
    ? "metric"
    : "unknown";
};
