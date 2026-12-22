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
 * transition is evaluated on. A lambda or a kernel that names its own input
 * `state` has it under another name in the linked function, so the bound
 * bodies and the function's own code each read what they mean. No backend
 * sees a `metricRef`.
 */
import { hirChildren, hirMetricStateName, walkHir } from "./hir";
import { lowerTypeScriptToHir } from "./lower-typescript";
import { typecheckHir } from "./typecheck";

import type { HirDiagnostic, HirExpr, HirFunction, Span } from "./hir";
import type { HirFunctionContext, HirMetricContext } from "./surface-context";

/**
 * A metric's body with the metrics it reads and its size, or why it has none
 * to read.
 */
type ResolvedMetric =
  | { ok: true; body: HirExpr; reads: string[]; size: number }
  | { ok: false; message: string };

/**
 * The most that one compilation binds of metric bodies into the code that
 * reads them, as the sum of their sizes. Each function that reads a metric
 * takes a copy of its body, so a net with one large metric and many readers
 * of it grows with their product.
 */
const maxLinkedMetricSize = 200_000;

/** What one compilation may still bind of metric bodies. */
export type MetricLinkBudget = {
  /**
   * Takes `size` out of the budget. Where it has less left it takes none,
   * answers `false`, and is spent.
   */
  take: (size: number) => boolean;
  /** Whether a `take` was refused: nothing more is bound from then on. */
  spent: () => boolean;
};

/** A budget of `size`: by default, what one compilation starts with. */
export const createMetricLinkBudget = (
  size = maxLinkedMetricSize,
): MetricLinkBudget => {
  let remaining = size;
  let spent = false;
  return {
    take: (taken) => {
      spent ||= taken > remaining;
      if (!spent) {
        remaining -= taken;
      }
      return !spent;
    },
    spent: () => spent,
  };
};

const resolvedMetrics = new WeakMap<
  HirMetricContext,
  Map<string, ResolvedMetric>
>();

/**
 * The names of the metrics `expr` reads, each once, in the order of the code,
 * and the size of `expr`: one for each node, and for a text its length as
 * well, since every copy holds the whole text.
 */
const metricReadsOf = (expr: HirExpr): { reads: string[]; size: number } => {
  const names = new Set<string>();
  let size = 0;
  walkHir(expr, (node) => {
    size += node.kind === "stringLit" ? 1 + node.value.length : 1;
    if (node.kind === "metricRef") {
      names.add(node.name);
    }
  });
  return { reads: [...names], size };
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
      return {
        ok: false,
        message: `Metric \`${name}\` has no code, or an expression that does not check.`,
      };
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
      ...metricReadsOf(lowered.fn.body),
    };
  };
  const resolved = compute();
  byName.set(name, resolved);
  return resolved;
};

/** Whether a value is an object that is no array. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether an object is a span of source text: a start, a length and nothing else. */
const isSpan = (value: Record<string, unknown>): boolean =>
  typeof value.start === "number" &&
  typeof value.length === "number" &&
  Object.keys(value).length === 2;

/** Whether an object is a node of the HIR: a kind, an id and a span. */
const isNode = (value: Record<string, unknown>): boolean =>
  typeof value.kind === "string" &&
  typeof value.id === "number" &&
  isRecord(value.span);

/**
 * A copy of a tree with new node ids, each `metricRef` replaced by a read of
 * the local that holds its value, and every span moved to `span` where one
 * is given: a body bound from another metric has no text of its own in the
 * code that reads it. The reads listed in `input`, by the id of their node,
 * read the local `input.name` in the copy.
 */
const rewrite = <Tree>(
  tree: Tree,
  options: {
    localOf: ReadonlyMap<string, string>;
    nextId: () => number;
    span?: Span;
    input?: { reads: ReadonlySet<number>; name: string };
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
    if (
      isNode(value) &&
      value.kind === "localRef" &&
      options.input?.reads.has(value.id as number)
    ) {
      return {
        kind: "localRef",
        name: options.input.name,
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

/** The names the callback of a node takes, for the nodes that hold one. */
const callbackParametersOf = (node: HirExpr): string[] => {
  switch (node.kind) {
    case "arrayMap":
    case "arrayFilter":
      return [node.param, node.indexParam].flatMap(
        (param) => param?.name ?? [],
      );
    case "arrayReduce":
      return [node.accParam, node.param, node.indexParam].flatMap(
        (param) => param?.name ?? [],
      );
    case "distributionMap":
      return [node.param.name];
    default:
      return [];
  }
};

/** Every name a tree binds: a hoisted metric takes none of them. */
const boundNamesOf = (expr: HirExpr, into: Set<string>): void => {
  walkHir(expr, (node) => {
    if (node.kind === "let") {
      for (const binding of node.bindings) {
        into.add(binding.name);
      }
    }
    for (const name of callbackParametersOf(node)) {
      into.add(name);
    }
  });
};

/**
 * The reads of the local `name` in `expr` that reach past it, by the id of
 * their node: those no `let` and no callback of `expr` binds the name for.
 */
const outerReadsOf = (expr: HirExpr, name: string): Set<number> => {
  const reads = new Set<number>();
  const visit = (node: HirExpr, bound: boolean): void => {
    if (node.kind === "localRef") {
      if (node.name === name && !bound) {
        reads.add(node.id);
      }
      return;
    }
    if (node.kind === "let") {
      // Each binding is in scope for the ones after it and for the body.
      let within = bound;
      for (const binding of node.bindings) {
        visit(binding.value, within);
        within ||= binding.name === name;
      }
      visit(node.body, within);
      return;
    }
    // A callback binds its parameters for its body, and for nothing else of
    // the node that holds it.
    const callback = "body" in node ? node.body : null;
    const inCallback = bound || callbackParametersOf(node).includes(name);
    for (const child of hirChildren(node)) {
      visit(child, child === callback ? inCallback : bound);
    }
  };
  visit(expr, false);
  return reads;
};

/** A function with every metric read replaced by a binding, or why one could not be. */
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
 * With a `budget`, the bodies to bind are sized before any is copied. A
 * function that would bind more than the budget has left is reported at its
 * first read, and so is every function after it, without another walk.
 */
export const linkMetricReads = (
  fn: HirFunction,
  context: HirMetricContext | null,
  budget?: MetricLinkBudget,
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
  const overBudget: LinkMetricsResult = {
    ok: false,
    diagnostics: [
      {
        code: "hir:metric-read",
        message:
          "Each reader of a metric compiles its own copy of it, and this net has more of those copies than one net may compile.",
        severity: "error",
        span: references[0]!.span,
      },
    ],
  };
  if (budget?.spent()) {
    return overBudget;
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

  let size = 0;
  const bodies = order.map((name) => {
    const resolved = resolveMetric(context, name);
    if (!resolved.ok) {
      throw new Error(`Metric ${name} was visited and does not resolve`);
    }
    size += resolved.size;
    return resolved.body;
  });
  if (budget && !budget.take(size)) {
    return overBudget;
  }

  const taken = new Set(fn.params.map((param) => param.name));
  taken.add(hirMetricStateName);
  for (const body of [fn.body, ...bodies]) {
    boundNamesOf(body, taken);
  }
  /** `base`, with `_` after it while the name is taken. */
  const fresh = (base: string): string => {
    let name = base;
    while (taken.has(name)) {
      name += "_";
    }
    taken.add(name);
    return name;
  };
  const localOf = new Map(
    order.map((name, index) => [name, fresh(`metricValue${index}`)]),
  );
  // The bound bodies read the frame as `state`. A lambda or a kernel that
  // names its own input `state` reads it under another name here, and only
  // a metric's `state` is the frame itself.
  const ownInput =
    fn.surface !== "metric" && fn.params[0]?.name === hirMetricStateName
      ? {
          reads: outerReadsOf(fn.body, hirMetricStateName),
          name: fresh(hirMetricStateName),
        }
      : undefined;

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
      params: fn.params.map((param, index) =>
        ownInput && index === 0 ? { ...param, name: ownInput.name } : param,
      ),
      body: {
        kind: "let",
        id: 0,
        span: fn.body.span,
        bindings,
        body: rewrite(fn.body, { localOf, nextId, input: ownInput }),
      },
    },
  };
};
