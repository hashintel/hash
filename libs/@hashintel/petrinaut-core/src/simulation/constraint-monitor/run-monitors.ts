import { createUserKeyedRecord, getOwn } from "../../validation/record-keys";
import { createHirMetricEvaluator } from "../frames/hir-metric";
import { createMonteCarloFrameReader } from "../monte-carlo/frame-reader";
import { marginOf } from "./margin";
import {
  createConstraintMonitor,
  type ConstraintMonitor,
  type ConstraintVerdict,
} from "./monitor";
import { planConstraint } from "./plan";

import type { HirArtifacts, HirConstraintArtifact } from "../../hir-runtime";
import type { ModelConstraint, Place } from "../../types/sdcpn";
import type { SimulationFrameReader } from "../api";
import type { SimulationCompletionReason } from "../engine/compute-next-frame";
import type { MonteCarloRunState } from "../monte-carlo/internal-types";

/**
 * Why a constraint gets no verdict: a code to branch on, and a sentence for
 * whoever wrote the constraint.
 *
 * - `simulator`: what computes the run judges no constraint. No monitor
 *   gives this one: `constraintsUnjudgedBy` reads it off a simulator's
 *   manifest.
 * - `not-compiled`: the text of the constraint does not compile.
 * - `not-monitorable`: it compiles, and no monitor judges a constraint of
 *   its form.
 * - `no-value`: a comparison had no value at some instant of the run.
 */
export type ConstraintUnjudged = {
  code: "simulator" | "not-compiled" | "not-monitorable" | "no-value";
  reason: string;
};

/** What one run says of one constraint. */
export type ConstraintRunResult =
  | {
      status: "monitored";
      verdict: ConstraintVerdict;
      /**
       * True where a comparison reads a value that moves between two events
       * of the run. The monitor holds each value from one observation to the
       * next, so the verdict is that of the run as it was observed.
       */
      approximate: boolean;
    }
  | ({ status: "unjudged" } & ConstraintUnjudged);

/** What a run says of the constraints of its net, by constraint id. */
export type ConstraintRunResults = Record<string, ConstraintRunResult>;

/** The monitors of one run, one per constraint of its net. */
export type RunConstraintMonitors = {
  /**
   * Gives the monitors the state the run stands at. Called once the run has
   * advanced, whatever the advance was.
   */
  observe(): void;
  /** The run has ended where it stands, for this reason. */
  finish(reason: SimulationCompletionReason): void;
  read(): ConstraintRunResults;
};

/** A run as its monitors read it: its state and the time it has reached. */
export type MonitoredRun = {
  readonly run: MonteCarloRunState;
  readonly time: number;
};

type Entry = {
  id: string;
  observe(time: number, frame: SimulationFrameReader): void;
  finish(time: number, forEver: boolean): void;
  read(): ConstraintRunResult;
};

const unjudged = (
  id: string,
  code: ConstraintUnjudged["code"],
  reason: string,
): Entry => {
  const result: ConstraintRunResult = { status: "unjudged", code, reason };
  return { id, observe() {}, finish() {}, read: () => result };
};

const createEntry = (
  constraint: Pick<ModelConstraint, "id" | "name">,
  artifact: HirConstraintArtifact,
  places: readonly Pick<Place, "id" | "name">[],
): Entry => {
  const { id } = constraint;
  if (!artifact.compiled) {
    return unjudged(id, "not-compiled", artifact.reason);
  }
  const planned = planConstraint(artifact.formula);
  if (!planned.ok) {
    return unjudged(id, "not-monitorable", planned.reason);
  }
  const { plan } = planned;
  if (plan.atomCount > artifact.atoms.length) {
    return unjudged(
      id,
      "not-compiled",
      "The constraint reads a comparison it does not have.",
    );
  }

  const monitor: ConstraintMonitor = createConstraintMonitor(plan);
  const atoms = artifact.atoms.map((atom) => ({
    evaluate: createHirMetricEvaluator({
      kind: "Constraint",
      metricName: constraint.name,
      artifact: atom,
      places,
    }),
    holdsAtZero: atom.holdsAtZero,
  }));
  const approximate = artifact.atoms.some(
    (atom) => atom.shape === "continuous",
  );
  const margins = new Float64Array(atoms.length);
  /** Set once a comparison had no value: the run then says nothing of the constraint. */
  let failure: string | null = null;

  /** Runs a step of the monitor, which a comparison with no value ends. */
  const guarded = (time: number, step: () => void): void => {
    if (failure !== null) {
      return;
    }
    try {
      step();
    } catch (error) {
      failure = `${error instanceof Error ? error.message : String(error)} At time ${time}.`;
    }
  };

  return {
    id,
    observe: (time, frame) =>
      guarded(time, () => {
        for (const [index, atom] of atoms.entries()) {
          margins[index] = marginOf(atom.evaluate(frame), atom.holdsAtZero);
        }
        monitor.observe(time, margins);
      }),
    finish: (time, forEver) =>
      guarded(time, () => monitor.finish(time, forEver)),
    read: () =>
      failure === null
        ? { status: "monitored", verdict: monitor.read(), approximate }
        : { status: "unjudged", code: "no-value", reason: failure },
  };
};

/**
 * Builds the monitors of a run from the constraints its net's artifacts
 * carry, and gives them the state the run starts from. Null for a net with no
 * constraint to judge.
 *
 * The run is observed where it stands after each advance, and a value holds
 * from one observation to the next. For a state that changes only when a
 * transition fires that is the run itself. A value that moves between events
 * is held too, and the result says so.
 *
 * A run that ends in a deadlock keeps its last state for all time, so every
 * instant of it is judged. A run stopped at its end time is cut there, and an
 * instant is judged only where the run covers all the constraint reads from
 * it.
 */
export const createRunConstraintMonitors = (args: {
  position: MonitoredRun;
  /** The constraints of the root net. */
  constraints: readonly Pick<ModelConstraint, "id" | "name">[] | undefined;
  artifacts: HirArtifacts["constraints"];
  /** The places of the root net, which a constraint reads by name. */
  places: readonly Pick<Place, "id" | "name">[];
}): RunConstraintMonitors | null => {
  const { position, places } = args;
  const entries = (args.constraints ?? []).flatMap((constraint) => {
    const artifact = getOwn(args.artifacts, constraint.id);
    return artifact ? [createEntry(constraint, artifact, places)] : [];
  });
  if (entries.length === 0) {
    return null;
  }

  const observe = (): void => {
    const { time } = position;
    // A run reuses its buffers, so each observation reads through a reader
    // of its own.
    const frame = createMonteCarloFrameReader(position.run, {
      number: position.run.frameNumber,
      time,
    });
    for (const entry of entries) {
      entry.observe(time, frame);
    }
  };
  observe();

  return {
    observe,
    finish(reason) {
      for (const entry of entries) {
        entry.finish(position.time, reason === "deadlock");
      }
    },
    read() {
      const results = createUserKeyedRecord<ConstraintRunResult>();
      for (const entry of entries) {
        results[entry.id] = entry.read();
      }
      return results;
    },
  };
};
