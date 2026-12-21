/** One call that reads, checks and lowers a text, and the values of a model computed from it. */
import { checkExpression } from "./check";
import { lowerConstraint, type ConstraintProgram } from "./constraint-program";
import {
  evaluateExpression,
  evaluationBudget,
  type EvaluationBudget,
  type ExpressionValues,
} from "./evaluate";
import { formatExpression } from "./format";
import { lowerToTypeScript } from "./lower";
import { metricChains, type MetricChains } from "./metric-chains";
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

/** What an expression lowers to, by what it is for. */
export type LoweredExpression =
  /** `body` is the body of the metric function. */
  | { kind: "metric"; body: string }
  | { kind: "constraint"; program: ConstraintProgram };

export type ExpressionAnalysis = {
  tokens: ExpressionToken[];
  /** Null for a text with nothing in it, and for one too long or nested too deeply to parse. */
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
  /** The text as `formatExpression` writes it, where it checks with no diagnostic. */
  formatted: string | null;
  /** Where the text checks with no diagnostic. */
  lowered: LoweredExpression | null;
};

/**
 * What is known of each metric of a model object, computed once by name. A
 * model is a snapshot, so what is kept of one stays what it gives: a change
 * is a new model, which starts with nothing kept.
 */
type MetricCache<Value> = WeakMap<ExpressionModel, Map<string, Value>>;

/** What `compute` gives for a metric of a model: computed on the first call, and kept for the next. */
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

/** The metric of a model by its name. */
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

/**
 * Calls `settle` on each metric that `name` reads, straight or through
 * others, after the metrics that one reads, and leaves out the ones `settled`
 * says are done. What `settle` then asks of the metrics its own reads is
 * done already, so a long chain of reads is no deeper a call than a short one.
 */
const readsFirst = (
  model: ExpressionModel,
  name: string,
  settled: (read: string) => boolean,
  settle: (read: string) => void,
): void => {
  const started = new Set([name]);
  const path = [{ name, reads: metricsReadBy(model, name), next: 0 }];
  while (path.length > 0) {
    const step = path.at(-1)!;
    const read = step.reads[step.next];
    if (read === undefined) {
      path.pop();
      if (path.length > 0) {
        settle(step.name);
      }
      continue;
    }
    step.next += 1;
    if (!started.has(read) && !settled(read)) {
      started.add(read);
      path.push({ name: read, reads: metricsReadBy(model, read), next: 0 });
    }
  }
};

const chainsCache = new WeakMap<ExpressionModel, MetricChains>();

/** The chains of reads among the metrics of a model, walked once per model object. */
const chainsOf = (model: ExpressionModel): MetricChains => {
  let chains = chainsCache.get(model);
  if (!chains) {
    chains = metricChains(
      model.metrics.map((metric) => metric.name),
      (name) => metricsReadBy(model, name),
    );
    chainsCache.set(model, chains);
  }
  return chains;
};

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
      diagnostics: syntaxDiagnostics,
      type: null,
      memberScopes: [],
      rowScopes: [],
      overTokens: [],
      formatted: null,
      lowered: null,
    };
  }
  const { types, ...checked } = checkExpression(
    tree,
    model,
    target,
    chainsOf(model).chainFrom,
  );
  const { references } = checked;
  const diagnostics = [...syntaxDiagnostics, ...checked.diagnostics];

  // The check has found every chain that never ends, so reading on ends.
  if (diagnostics.length === 0) {
    const read = new Set<string>();
    for (const reference of references) {
      if (reference.target !== "metric" || read.has(reference.name)) {
        continue;
      }
      read.add(reference.name);
      // A metric written in TypeScript has no analysis, and is read as it is.
      if (analyzeRead(reference.name)?.lowered === null) {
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

  const lower = (): LoweredExpression => {
    const checkedTree = { references, types, overTokens: checked.overTokens };
    return target.kind === "constraint"
      ? { kind: "constraint", program: lowerConstraint(tree, checkedTree) }
      : {
          kind: "metric",
          body: lowerToTypeScript(checkedTree, (write) => write(tree)),
        };
  };

  const checks = diagnostics.length === 0;
  return {
    ...checked,
    tokens,
    tree,
    diagnostics,
    formatted: checks ? formatExpression(tree) : null,
    lowered: checks ? lower() : null,
  };
};

const analysisCache: MetricCache<ExpressionAnalysis | null> = new WeakMap();

/**
 * The analysis of a metric's expression, for what reads the metric, or null
 * for one written in TypeScript. A blank text is analyzed as `0`: the body
 * `metricBodiesOf` gives a blank text returns 0.
 */
const analyzeMetric = (
  model: ExpressionModel,
  name: string,
): ExpressionAnalysis | null => {
  const analyzeOne = (one: string): ExpressionAnalysis | null =>
    cached(analysisCache, model, one, () => {
      const metric = metricOf(model, one);
      return typeof metric?.expression === "string"
        ? analyze(
            metric.expression.trim() === "" ? "0" : metric.expression,
            model,
            { kind: "metric", self: one },
            (read) => analyzeMetric(model, read),
          )
        : null;
    });
  if (!analysisCache.get(model)?.has(name)) {
    readsFirst(
      model,
      name,
      (read) => analysisCache.get(model)?.has(read) === true,
      analyzeOne,
    );
  }
  return analyzeOne(name);
};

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

const budgets = new WeakMap<ExpressionModel, EvaluationBudget>();

/** What is left of the work the values of one model object may take. */
const budgetOf = (model: ExpressionModel): EvaluationBudget => {
  let budget = budgets.get(model);
  if (!budget) {
    budget = evaluationBudget();
    budgets.set(model, budget);
  }
  return budget;
};

/**
 * The values of a model at the instant its counts and parameter values
 * describe. A metric's value is computed from its expression, once per model
 * object, and is null where that does not check. The metrics of one model
 * object share one budget of work: a metric it runs out on has no value.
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
      model.parameters.find((parameter) => parameter.name === name)?.value,
    metric: (name) => {
      /** The value of one metric, computed where the values of the metrics it reads are kept. */
      const valueOf = (one: string): number | null =>
        cached(valueCache, model, one, () => {
          const analysis = analyzeMetric(model, one);
          const value =
            analysis?.tree && analysis.lowered
              ? evaluateExpression(
                  analysis.tree,
                  analysis,
                  values,
                  budgetOf(model),
                )
              : null;
          return typeof value === "number" ? value : null;
        });
      if (!valueCache.get(model)?.has(name)) {
        readsFirst(
          model,
          name,
          (read) => valueCache.get(model)?.has(read) === true,
          valueOf,
        );
      }
      return valueOf(name);
    },
  };
  return values;
};
