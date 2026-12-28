import type { ConstraintNode } from "../../expression";

/** Whether a node keeps the least or the greatest value of its input. */
export type MonitorAggregate = "min" | "max";

/**
 * One node of a plan. `delay` is how long after an instant the node's value
 * at that instant is known. It is null where the node has one value for the
 * whole run.
 *
 * A `window` gives a value at every instant: the least or greatest of its
 * input from `from` to `to` after that instant. An `overRun` gives one value:
 * the least or greatest of its input from `from` to `to` after the start of
 * the run, `to` being infinite where the run itself is the bound.
 */
export type MonitorNode =
  | { op: "atom"; atom: number; delay: 0 }
  | { op: "constant"; value: boolean; delay: 0 }
  | { op: "not"; input: number; delay: number | null }
  | { op: "and" | "or"; inputs: number[]; delay: number | null }
  | {
      op: "window";
      aggregate: MonitorAggregate;
      from: number;
      to: number;
      input: number;
      delay: number;
    }
  | {
      op: "overRun";
      aggregate: MonitorAggregate;
      from: number;
      to: number;
      input: number;
      delay: null;
    };

/**
 * A constraint as a monitor computes it: its nodes in order, each after the
 * nodes it reads. The last node is the constraint. Each node is read by one
 * other node.
 */
export type ConstraintPlan = {
  nodes: MonitorNode[];
  /** How many margins the monitor is given at each observation. */
  atomCount: number;
};

/** The plan of a formula, or the reason no monitor judges it. */
export type ConstraintPlanResult =
  | { ok: true; plan: ConstraintPlan }
  | { ok: false; reason: string };

/** Whether a formula holds an `ALWAYS` or an `EVENTUALLY`: it then reads more than one instant. */
const readsARun = (node: ConstraintNode): boolean => {
  switch (node.kind) {
    case "atom":
    case "constant":
      return false;
    case "not":
      return readsARun(node.operand);
    case "and":
    case "or":
      return node.operands.some(readsARun);
    case "always":
    case "eventually":
      return true;
  }
};

/**
 * The plan of a constraint's formula, or why no monitor judges it.
 *
 * A formula with no `ALWAYS` and no `EVENTUALLY` is a condition on one
 * instant, and a constraint written that way is meant at every instant of the
 * run: it is planned as `ALWAYS` of itself. An `ALWAYS` or an `EVENTUALLY`
 * that reads to the end of the run gives one value for the run, so nothing
 * that reads a run can contain it.
 *
 * A window the constraint reads at the start of the run only is planned as an
 * `overRun` of its bounds: one value, known as far as the run has gone.
 * Inside another `ALWAYS` or `EVENTUALLY` it is read at every instant, and is
 * a `window`.
 */
export const planConstraint = (
  formula: ConstraintNode,
): ConstraintPlanResult => {
  const nodes: MonitorNode[] = [];
  let atomCount = 0;
  /** The reasons for which no monitor judges the formula, in the order found. */
  const refusals: string[] = [];

  const add = (node: MonitorNode): number => {
    nodes.push(node);
    return nodes.length - 1;
  };
  const delayOf = (index: number): number | null => nodes[index]!.delay;

  /** `atStart` says the reader takes the value at the start of the run only. */
  const build = (part: ConstraintNode, atStart: boolean): number => {
    switch (part.kind) {
      case "atom":
        atomCount = Math.max(atomCount, part.atom + 1);
        return add({ op: "atom", atom: part.atom, delay: 0 });
      case "constant":
        return add({ op: "constant", value: part.value, delay: 0 });
      case "not": {
        const input = build(part.operand, atStart);
        return add({ op: "not", input, delay: delayOf(input) });
      }
      case "and":
      case "or": {
        const inputs = part.operands.map((operand) => build(operand, atStart));
        let delay: number | null = 0;
        for (const input of inputs) {
          const inputDelay = delayOf(input);
          delay =
            delay === null || inputDelay === null
              ? null
              : Math.max(delay, inputDelay);
        }
        return add({ op: part.kind, inputs, delay });
      }
      case "always":
      case "eventually": {
        const input = build(part.operand, false);
        const inputDelay = delayOf(input);
        const aggregate = part.kind === "always" ? "min" : "max";
        if (inputDelay === null) {
          refusals.push(
            "An ALWAYS or an EVENTUALLY with no window reads to the end of the run, so it cannot be inside another one.",
          );
        }
        const { from, to } = part.window ?? {
          from: 0,
          to: Number.POSITIVE_INFINITY,
        };
        if (
          part.window !== null &&
          !(from >= 0 && to >= from && Number.isFinite(to))
        ) {
          refusals.push(
            `A window runs from a time to a later one, both 0 or more, and this one runs from ${from} to ${to}.`,
          );
        }
        return inputDelay === null || part.window === null || atStart
          ? add({ op: "overRun", aggregate, from, to, input, delay: null })
          : add({
              op: "window",
              aggregate,
              from,
              to,
              input,
              delay: inputDelay + to,
            });
      }
    }
  };

  build(
    readsARun(formula)
      ? formula
      : { kind: "always", window: null, operand: formula },
    true,
  );
  const [refusal] = refusals;
  return refusal === undefined
    ? { ok: true, plan: { nodes, atomCount } }
    : { ok: false, reason: refusal };
};
