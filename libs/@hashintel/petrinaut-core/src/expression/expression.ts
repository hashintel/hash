/** The entry of the expression layer: one call that reads, checks and lowers a text. */
import { checkExpression } from "./check";
import { lowerConstraint, type ConstraintProgram } from "./constraint-program";
import { evaluateExpression, type ExpressionValues } from "./evaluate";
import { formatExpression } from "./format";
import { lowerToTypeScript } from "./lower";
import { readMetricExpression, writeMetricExpression } from "./metric-code";
import { parseExpression } from "./parse";
import { tokenizeExpression } from "./tokenize";

import type {
  ExpressionType,
  MemberScope,
  ResolvedReference,
  RowScope,
} from "./check";
import type { ExpressionModel, ExpressionTarget } from "./model";
import type {
  ExpressionDiagnostic,
  ExpressionNode,
  ExpressionToken,
} from "./syntax";

export { evaluateExpression } from "./evaluate";
export type { ExpressionTrace, ExpressionValue } from "./evaluate";
export {
  expressionFunctions,
  functionNamed,
  parameterAt,
  parametersOf,
  signatureOf,
  windowBounds,
} from "./functions";
export type { ExpressionFunction } from "./functions";
export {
  isTypeScriptMetric,
  readMetricExpression,
  writeMetricExpression,
} from "./metric-code";
export type {
  ExpressionModel,
  ExpressionTarget,
  ReferenceTarget,
} from "./model";
export { renameInExpression, type ExpressionRenames } from "./rename";
export { walkExpression, writeName } from "./syntax";
export type { CallNode, ExpressionDiagnostic, ExpressionNode } from "./syntax";

/** What an expression lowers to, by what it is for. */
export type LoweredExpression =
  | {
      kind: "metric";
      /**
       * The TypeScript expression, with the metrics it reads written out
       * in it: what a metric that reads this one takes.
       */
      expression: string;
      /** The body of the metric function. */
      body: string;
    }
  | { kind: "constraint"; program: ConstraintProgram };

export type ExpressionAnalysis = {
  tokens: ExpressionToken[];
  /** Null for a text with nothing in it. */
  tree: ExpressionNode | null;
  references: ResolvedReference[];
  /** In the order of the text. */
  diagnostics: ExpressionDiagnostic[];
  type: ExpressionType | null;
  /** Where a name can be written after a dot, and what it is read from. */
  memberScopes: MemberScope[];
  /** The arguments computed per token. */
  rowScopes: RowScope[];
  /** Where the name of each call of the form on a list of tokens starts. */
  overTokens: number[];
  /** The text as the editor leaves it, where it parses. */
  formatted: string | null;
  /** Where the text checks with no diagnostic. */
  lowered: LoweredExpression | null;
};

/** What is known of each metric of a model object, computed once by name. */
type MetricCache<Value> = WeakMap<ExpressionModel, Map<string, Value>>;

const cached = <Value>(
  cache: MetricCache<Value>,
  model: ExpressionModel,
  name: string,
  compute: () => Value,
): Value => {
  let byName = cache.get(model);
  if (!byName) {
    byName = new Map();
    cache.set(model, byName);
  }
  if (!byName.has(name)) {
    byName.set(name, compute());
  }
  return byName.get(name)!;
};

const metricOf = (model: ExpressionModel, name: string) =>
  model.metrics.find((metric) => metric.name === name);

const readsCache: MetricCache<string[]> = new WeakMap();

/** The metrics a metric's expression reads, as the check resolves its names. */
const metricsReadBy = (model: ExpressionModel, name: string): string[] =>
  cached(readsCache, model, name, () => {
    const metric = metricOf(model, name);
    if (typeof metric?.expression !== "string") {
      return [];
    }
    const { tree } = parseExpression(
      tokenizeExpression(metric.expression),
      metric.expression.length,
    );
    if (tree === null) {
      return [];
    }
    return checkExpression(tree, model, { kind: "metric", self: name })
      .references.filter((reference) => reference.target === "metric")
      .map((reference) => reference.name);
  });

/** `analyzeRead` gives the analysis of a metric the text reads. */
const analyze = (
  text: string,
  model: ExpressionModel,
  target: ExpressionTarget,
  analyzeRead: (name: string) => ExpressionAnalysis | null,
): ExpressionAnalysis => {
  const tokens = tokenizeExpression(text);
  const { tree, diagnostics: syntaxDiagnostics } = parseExpression(
    tokens,
    text.length,
  );
  if (tree === null) {
    return {
      tokens,
      tree,
      references: [],
      diagnostics: [],
      type: null,
      memberScopes: [],
      rowScopes: [],
      overTokens: [],
      formatted: null,
      lowered: null,
    };
  }
  const { types, ...checked } = checkExpression(tree, model, target, (name) =>
    metricsReadBy(model, name),
  );
  const { references } = checked;
  const diagnostics = [...syntaxDiagnostics, ...checked.diagnostics];

  // The check has found every chain that never ends, so reading on ends.
  const inlined = new Map<string, string | null>();
  if (diagnostics.length === 0) {
    for (const reference of references) {
      if (reference.target !== "metric" || inlined.has(reference.name)) {
        continue;
      }
      // A metric written in TypeScript is read where the body runs, through
      // the `metrics` object of the metric surface.
      const lowered = analyzeRead(reference.name)?.lowered;
      const expression =
        metricOf(model, reference.name)?.expression === null
          ? `metrics[${JSON.stringify(reference.name)}]`
          : lowered?.kind === "metric"
            ? lowered.expression
            : null;
      inlined.set(reference.name, expression);
      if (expression === null) {
        diagnostics.push({
          severity: "error",
          message: `"${reference.name}" does not check: it needs fixing first.`,
          from: reference.from,
          to: reference.to,
        });
      }
    }
  }
  diagnostics.sort((left, right) => left.from - right.from);

  const inlineMetric = (name: string) => inlined.get(name) ?? "Number.NaN";
  const lower = (): LoweredExpression => {
    const checkedTree = { references, types, overTokens: checked.overTokens };
    if (target.kind === "constraint") {
      return {
        kind: "constraint",
        program: lowerConstraint(tree, checkedTree, inlineMetric),
      };
    }
    const expression = lowerToTypeScript(tree, checkedTree, inlineMetric);
    return { kind: "metric", expression, body: `return ${expression};` };
  };

  return {
    ...checked,
    tokens,
    tree,
    diagnostics,
    formatted: syntaxDiagnostics.length === 0 ? formatExpression(tree) : null,
    lowered: diagnostics.length === 0 ? lower() : null,
  };
};

const analysisCache: MetricCache<ExpressionAnalysis | null> = new WeakMap();

/** The analysis of a metric's expression, or null for one written in TypeScript. */
const analyzeMetric = (
  model: ExpressionModel,
  name: string,
): ExpressionAnalysis | null =>
  cached(analysisCache, model, name, () => {
    const metric = metricOf(model, name);
    return typeof metric?.expression === "string"
      ? analyze(
          metric.expression,
          model,
          { kind: "metric", self: name },
          (read) => analyzeMetric(model, read),
        )
      : null;
  });

/**
 * Tokenizes, parses, checks and lowers an expression against a model. A
 * metric it reads is analyzed in turn, once per model object: one that does
 * not check is reported at the name that reads it.
 */
export const analyzeExpression = (
  text: string,
  model: ExpressionModel,
  target: ExpressionTarget,
): ExpressionAnalysis =>
  analyze(text, model, target, (name) => analyzeMetric(model, name));

const valueCache: MetricCache<number | null> = new WeakMap();

/**
 * The values of a model at the instant its counts and parameter values
 * describe. A metric's value is computed from its expression, and is null
 * where that does not check.
 */
export const valuesOfModel = (model: ExpressionModel): ExpressionValues => {
  const values: ExpressionValues = {
    place: (name) => {
      const place = model.places.find((candidate) => candidate.name === name);
      return place
        ? {
            tokens: place.tokens ?? null,
            count: place.tokens?.length ?? place.count ?? null,
          }
        : null;
    },
    parameter: (name) =>
      model.parameters.find((parameter) => parameter.variableName === name)
        ?.value,
    metric: (name) =>
      cached(valueCache, model, name, () => {
        const analysis = analyzeMetric(model, name);
        const value =
          analysis?.tree && analysis.lowered
            ? evaluateExpression(analysis.tree, analysis, values)
            : null;
        return typeof value === "number" ? value : null;
      }),
  };
  return values;
};

/**
 * The code of each metric whose stored body no longer follows from its
 * expression: after a metric it reads changed, or a name it uses.
 */
export const staleMetricCodes = (
  metrics: readonly { id: string; name: string; code: string }[],
  names: Pick<ExpressionModel, "places" | "parameters">,
): { id: string; code: string }[] => {
  const read = metrics.map((metric) => ({
    metric,
    expression: readMetricExpression(metric.code),
  }));
  const model: ExpressionModel = {
    ...names,
    metrics: read.map(({ metric, expression }) => ({
      name: metric.name,
      expression,
    })),
  };
  return read.flatMap(({ metric, expression }) => {
    if (expression === null) {
      return [];
    }
    const { lowered } = analyzeExpression(expression, model, {
      kind: "metric",
      self: metric.name,
    });
    const code = writeMetricExpression(
      expression,
      lowered?.kind === "metric" ? lowered.body : null,
      metric.code,
    );
    return code === metric.code ? [] : [{ id: metric.id, code }];
  });
};

/**
 * The metrics whose code changes when the metric `metricId` takes `text`:
 * the text goes in first with the body it had, then every body that no
 * longer follows from its text is written again, this metric's and those of
 * the metrics that read it.
 */
export const metricCodesAfterEdit = (
  metrics: readonly { id: string; name: string; code: string }[],
  metricId: string,
  text: string,
  names: Pick<ExpressionModel, "places" | "parameters">,
): { id: string; code: string }[] => {
  const written = metrics.map((entry) =>
    entry.id === metricId
      ? { ...entry, code: writeMetricExpression(text, null, entry.code) }
      : entry,
  );
  const stale = staleMetricCodes(written, names);
  return written.flatMap((entry, index) => {
    const code =
      stale.find((update) => update.id === entry.id)?.code ?? entry.code;
    return code === metrics[index]?.code ? [] : [{ id: entry.id, code }];
  });
};
