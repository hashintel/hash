/**
 * Resolves the reads of model metrics in a lowered function.
 *
 * `metrics.<name>` lowers to a `metricRef` node. Before a program is emitted
 * every metric the function reads, directly or through another metric, is
 * bound once at the top of its body, in the order that lets each read what
 * it needs:
 *
 *   let metricValue0 = <body of Total>
 *       metricValue1 = <body of Share, reading metricValue0>
 *   in <the function's own body, reading metricValue1>
 *
 * A metric body reads the net through the local `state`, so a function that
 * reads a metric reads `state` too: the metric surface has it as its
 * parameter, and the lambda and kernel emitters bind it to the frame the
 * transition is evaluated on. No backend sees a `metricRef`.
 */
import { HIR_METRIC_STATE_NAME, walkHir } from "./hir";
import { lowerTypeScriptToHir } from "./lower-typescript";
import { typecheckHir } from "./typecheck";

import type { HirDiagnostic, HirExpr, HirFunction, Span } from "./hir";
import type { HirFunctionContext, HirMetricContext } from "./surface-context";

type ResolvedMetric =
  | { ok: true; body: HirExpr; reads: string[] }
  | { ok: false; message: string };

const resolvedMetrics = new WeakMap<
  HirMetricContext,
  Map<string, ResolvedMetric>
>();

/** The names of the metrics `expr` reads, each once, in the order of the code. */
const metricReadsOf = (expr: HirExpr): string[] => {
  const names = new Set<string>();
  walkHir(expr, (node) => {
    if (node.kind === "metricRef") {
      names.add(node.name);
    }
  });
  return [...names];
};

/** A metric's own body, lowered and checked as a metric, once per context. */
const resolveMetric = (
  context: HirMetricContext,
  name: string,
): ResolvedMetric => {
  let byName = resolvedMetrics.get(context);
  if (!byName) {
    byName = new Map();
    resolvedMetrics.set(context, byName);
  }
  const known = byName.get(name);
  if (known) {
    return known;
  }
  const compute = (): ResolvedMetric => {
    // Last name wins for duplicates, as for places.
    const metric = context.metrics?.findLast(
      (candidate) => candidate.name === name,
    );
    if (!metric) {
      return { ok: false, message: `Unknown metric \`${name}\`.` };
    }
    if (metric.code.trim() === "") {
      return { ok: false, message: `Metric \`${name}\` has no code yet.` };
    }
    const lowered = lowerTypeScriptToHir(metric.code, "metric");
    const diagnostics = lowered.ok
      ? typecheckHir(lowered.fn, { ...context, expected: "real" }).diagnostics
      : lowered.diagnostics;
    const error = diagnostics.find(
      (diagnostic) => diagnostic.severity === "error",
    );
    if (!lowered.ok || error) {
      return {
        ok: false,
        message: `Metric \`${name}\` does not compile: ${error?.message ?? "its code cannot be read."}`,
      };
    }
    return {
      ok: true,
      body: lowered.fn.body,
      reads: metricReadsOf(lowered.fn.body),
    };
  };
  const resolved = compute();
  byName.set(name, resolved);
  return resolved;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSpan = (value: Record<string, unknown>): boolean =>
  typeof value.start === "number" &&
  typeof value.length === "number" &&
  Object.keys(value).length === 2;

const isNode = (value: Record<string, unknown>): boolean =>
  typeof value.kind === "string" &&
  typeof value.id === "number" &&
  isRecord(value.span);

/**
 * A copy of a tree with new node ids, each `metricRef` replaced by a read of
 * the local that holds its value, and every span moved to `span` where one
 * is given: a body bound from another metric has no text of its own in the
 * code that reads it.
 */
const rewrite = <Tree>(
  tree: Tree,
  options: {
    localOf: ReadonlyMap<string, string>;
    nextId: () => number;
    span?: Span;
  },
): Tree => {
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(copy);
    }
    if (!isRecord(value)) {
      return value;
    }
    if (isSpan(value)) {
      return options.span ?? value;
    }
    if (isNode(value) && value.kind === "metricRef") {
      return {
        kind: "localRef",
        name: options.localOf.get(value.name as string) ?? value.name,
        id: options.nextId(),
        span: options.span ?? value.span,
      };
    }
    const node = isNode(value);
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        node && key === "id" ? options.nextId() : copy(entry),
      ]),
    );
  };
  return copy(tree) as Tree;
};

/** Every name a tree binds: a hoisted metric takes none of them. */
const boundNamesOf = (expr: HirExpr, into: Set<string>): void => {
  walkHir(expr, (node) => {
    switch (node.kind) {
      case "let":
        for (const binding of node.bindings) {
          into.add(binding.name);
        }
        break;
      case "arrayMap":
      case "arrayFilter":
        into.add(node.param.name);
        if (node.indexParam) {
          into.add(node.indexParam.name);
        }
        break;
      case "arrayReduce":
        into.add(node.accParam.name);
        into.add(node.param.name);
        if (node.indexParam) {
          into.add(node.indexParam.name);
        }
        break;
      case "distributionMap":
        into.add(node.param.name);
        break;
      default:
        break;
    }
  });
};

export type LinkMetricsResult =
  | { ok: true; fn: HirFunction }
  | { ok: false; diagnostics: HirDiagnostic[] };

/** The metric context a function of `context` reads `metrics.<name>` in, if it has one. */
export const metricContextOf = (
  context: HirFunctionContext | null,
): HirMetricContext | null => {
  if (context?.surface === "metric") {
    return context;
  }
  return context?.surface === "lambda" || context?.surface === "kernel"
    ? (context.metricContext ?? null)
    : null;
};

/**
 * Binds every metric `fn` reads at the top of its body. A function that
 * reads none comes back as it is. A metric that does not compile, or that
 * reads itself through the metrics it reads, is reported at each read of it.
 */
export const linkMetricReads = (
  fn: HirFunction,
  context: HirMetricContext | null,
): LinkMetricsResult => {
  const references: { name: string; span: Span }[] = [];
  walkHir(fn.body, (node) => {
    if (node.kind === "metricRef") {
      references.push({ name: node.name, span: node.span });
    }
  });
  if (references.length === 0 || !context?.metrics) {
    return { ok: true, fn };
  }

  // Each metric after the ones it reads.
  const order: string[] = [];
  const visit = (name: string, chain: readonly string[]): string | null => {
    if (order.includes(name)) {
      return null;
    }
    if (chain.includes(name)) {
      const through = chain.slice(chain.indexOf(name) + 1);
      return through.length === 0
        ? `Metric \`${name}\` reads itself.`
        : `Metric \`${name}\` reads itself, through ${through
            .map((link) => `\`${link}\``)
            .join(", ")}.`;
    }
    const resolved = resolveMetric(context, name);
    if (!resolved.ok) {
      return resolved.message;
    }
    for (const read of resolved.reads) {
      const error = visit(read, [...chain, name]);
      if (error !== null) {
        return error;
      }
    }
    order.push(name);
    return null;
  };

  const diagnostics: HirDiagnostic[] = [];
  for (const reference of references) {
    const message = visit(reference.name, []);
    if (message !== null) {
      diagnostics.push({
        code: "hir:metric-read",
        message,
        severity: "error",
        span: reference.span,
      });
    }
  }
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  const bodies = order.map((name) => {
    const resolved = resolveMetric(context, name);
    if (!resolved.ok) {
      throw new Error(`Metric ${name} was visited and does not resolve`);
    }
    return resolved.body;
  });

  const taken = new Set(fn.params.map((param) => param.name));
  taken.add(HIR_METRIC_STATE_NAME);
  for (const body of [fn.body, ...bodies]) {
    boundNamesOf(body, taken);
  }
  const localOf = new Map<string, string>();
  for (const [index, name] of order.entries()) {
    let local = `metricValue${index}`;
    while (taken.has(local)) {
      local += "_";
    }
    taken.add(local);
    localOf.set(name, local);
  }

  let id = 0;
  const nextId = () => {
    id += 1;
    return id;
  };
  // A bound body has no text in this code: its nodes sit on the first read.
  const anchor = references[0]!.span;
  const bindings = order.map((name, index) => ({
    name: localOf.get(name)!,
    nameSpan: anchor,
    value: rewrite(bodies[index]!, { localOf, nextId, span: anchor }),
  }));

  return {
    ok: true,
    fn: {
      ...fn,
      body: {
        kind: "let",
        id: 0,
        span: fn.body.span,
        bindings,
        body: rewrite(fn.body, { localOf, nextId }),
      },
    },
  };
};
