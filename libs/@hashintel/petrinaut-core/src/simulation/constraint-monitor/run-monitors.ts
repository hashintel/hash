import { createUserKeyedRecord, getOwn } from "../../validation/record-keys";
import {
  createHirMetricEvaluator,
  type HirMetricFrame,
} from "../frames/hir-metric";
import { createMonteCarloRunFrameView } from "../monte-carlo/frame-reader";
import { marginOf } from "./margin";
import {
  createConstraintMonitor,
  type ConstraintMonitor,
  type ConstraintVerdict,
} from "./monitor";
import { planConstraint } from "./plan";

import type { HirArtifacts, HirConstraintArtifact } from "../../hir-runtime";
import type { ModelConstraint, Place } from "../../types/sdcpn";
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
   *
   * `fired` says whether a transition fired in that advance. Where none
   * did, a constraint that only a firing can change is not read again: its
   * comparisons have the values they had. Left out, every constraint is
   * read.
   */
  observe(fired?: boolean): void;
  /** The run has ended where it stands, for this reason. */
  finish(reason: SimulationCompletionReason): void;
  /** What the run says of each constraint, as far as it has gone. */
  read(): ConstraintRunResults;
};

/** A run as its monitors read it: its state and the time it has reached. */
export type MonitoredRun = {
  readonly run: MonteCarloRunState;
  readonly time: number;
};

/** The monitor of one constraint. Each `time` is where the run stands. */
type Entry = {
  id: string;
  /**
   * True where a comparison reads a value that moves between two firings.
   * Where none does, the constraint changes only when a transition fires.
   */
  moves: boolean;
  /** Reads the comparisons off the frame and gives them to the monitor. */
  observe(time: number, frame: HirMetricFrame): void;
  /** The comparisons still have the values last read: only time went on. */
  hold(time: number): void;
  finish(time: number, forEver: boolean): void;
  read(): ConstraintRunResult;
};

const unjudged = (
  id: string,
  code: ConstraintUnjudged["code"],
  reason: string,
): Entry => {
  const result: ConstraintRunResult = { status: "unjudged", code, reason };
  return {
    id,
    moves: false,
    observe() {},
    hold() {},
    finish() {},
    read: () => result,
  };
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
  /** The margins of the comparisons, as last read. */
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
    moves: approximate,
    observe: (time, frame) =>
      guarded(time, () => {
        for (let index = 0; index < atoms.length; index += 1) {
          const atom = atoms[index]!;
          margins[index] = marginOf(atom.evaluate(frame), atom.holdsAtZero);
        }
        monitor.observe(time, margins);
      }),
    hold: (time) => guarded(time, () => monitor.observe(time, margins)),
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
 * transition fires that is the run itself, so a constraint that reads
 * nothing else is read after the firings alone. A value that moves between
 * events is read at every advance and held in between, and the result says
 * so.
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

  // One view of the run's buffers for every observation: a comparison is
  // read where the run stands, and reading it builds nothing.
  const frame = createMonteCarloRunFrameView(position.run);
  // A constraint with a value that moves between firings is read at every
  // advance. The others are steady from one firing to the next: they are
  // read after a firing, and an advance with none leaves them as they are.
  const moving = entries.filter((entry) => entry.moves);
  const steady = entries.filter((entry) => !entry.moves);
  /** True while the run has gone on since the steady constraints were last read. */
  let behind = false;
  /**
   * Tells the steady constraints how far the run went. An observation that
   * repeats the one before only says that time went on, so each verdict is
   * then the one it would be, had its monitor been given every advance.
   */
  const catchUp = (): void => {
    if (behind) {
      behind = false;
      const { time } = position;
      for (const entry of steady) {
        entry.hold(time);
      }
    }
  };

  const observe = (fired = true): void => {
    const { time } = position;
    for (const entry of fired ? entries : moving) {
      entry.observe(time, frame);
    }
    behind = !fired;
  };
  observe();

  return {
    observe,
    finish(reason) {
      catchUp();
      for (const entry of entries) {
        entry.finish(position.time, reason === "deadlock");
      }
    },
    read() {
      catchUp();
      const results = createUserKeyedRecord<ConstraintRunResult>();
      for (const entry of entries) {
        results[entry.id] = entry.read();
      }
      return results;
    },
  };
};
