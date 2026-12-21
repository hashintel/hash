/** One token, as the values of its attributes by their names. */
export type TokenValues = Readonly<Record<string, number | boolean | string>>;

/**
 * What an expression is written against: the names of a model, each with the
 * value it has where one is known. A name is looked up among the places
 * first, then the parameters, then the metrics.
 *
 * The name of a place, of a parameter, of a metric and of a token attribute
 * is what a text writes to read it: for a net, its `name`.
 *
 * A model is a snapshot: nothing in it changes once it is built. A change of
 * a name, of an expression or of a value is a new model, so what is computed
 * of a model object can be kept for as long as the object is.
 */
export type ExpressionModel = {
  readonly places: readonly {
    readonly name: string;
    /** What each of its tokens carries. None for a place with no token type. */
    readonly attributes?: readonly {
      readonly name: string;
      readonly type: "number" | "boolean" | "text";
    }[];
    /** Its tokens, where they are known one by one. */
    readonly tokens?: readonly TokenValues[] | null;
    /** How many tokens it holds, where the tokens themselves are not given. */
    readonly count?: number | null;
  }[];
  /** A parameter of type `boolean` is a condition, and so is its value. */
  readonly parameters: readonly {
    readonly name: string;
    readonly type: "number" | "boolean";
    readonly value?: number | boolean | null;
  }[];
  /** Every metric of the model. `expression` is null for one written in TypeScript. */
  readonly metrics: readonly {
    readonly name: string;
    readonly expression: string | null;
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

export type ReferenceTarget = "place" | "parameter" | "metric" | "unknown";

/** What a name of the model stands for. */
export const resolveName = (
  model: ExpressionModel,
  name: string,
): ReferenceTarget => {
  if (model.places.some((place) => place.name === name)) {
    return "place";
  }
  if (model.parameters.some((parameter) => parameter.name === name)) {
    return "parameter";
  }
  return model.metrics.some((metric) => metric.name === name)
    ? "metric"
    : "unknown";
};
