import { createUserKeyedRecord, getOwn } from "../../validation/record-keys";
import {
  createHirMetricEvaluator,
  type HirMetricFrame,
} from "../frames/hir-metric";
import { createMonteCarloRunFrameView } from "../monte-carlo/frame-reader";
import { marginOf } from "./margin";
import { createConstraintMonitor } from "./monitor";
import { planConstraint } from "./plan";

import type { HirArtifacts, HirConstraintArtifact } from "../../hir-runtime";
import type { ModelConstraint, Place } from "../../types/sdcpn";
import type {
  ConstraintRunResult,
  ConstraintRunResults,
  ConstraintUnjudged,
} from "../constraint-results";
import type { SimulationCompletionReason } from "../engine/compute-next-frame";
import type { MonteCarloRunState } from "../monte-carlo/internal-types";

/** The monitors of one run, one per constraint of its net. */
export type RunConstraintMonitors = {
  /**
   * Gives the monitors the state the run stands at. Called once the run has
   * advanced, whatever the advance was.
   *
   * `fired` says whether a transition fired in that advance. Where none
   * did, a constraint that only a firing can change is not read again: its
   * comparisons have the values they had.
   */
  observe(fired: boolean): void;
  /** The run has ended where it stands, for this reason. */
  finish(reason: SimulationCompletionReason): void;
  /** What the run says of each constraint, as far as it has gone. */
  read(): ConstraintRunResults;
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
  /**
   * The run has ended at `time`. `forEver` says its last state stands for
   * all time. The run is cut at `time` otherwise.
   */
  finish(time: number, forEver: boolean): void;
  /** What the run says of the constraint, as far as it has gone. */
  read(): ConstraintRunResult;
};

/** The entry of a constraint no monitor judges, with the reason. */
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

/**
 * The monitor of one constraint, fed from the frames of a run: the plan of
 * its formula, and a program per comparison that reads a margin off a frame.
 */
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

  const monitor = createConstraintMonitor(plan);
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
  /** The margins of the comparisons, as last read, and where the next ones are read into. */
  let margins = new Float64Array(atoms.length);
  let reading = new Float64Array(atoms.length);
  /**
   * Set while a comparison has no value in the state last read: when that
   * state is, and what to say of it. A state that lasts no time is not
   * judged, so it counts only once the run goes past that time or ends there.
   */
  let valueless: { time: number; reason: string } | null = null;
  /** Set once a comparison had no value in a state that counts: the run then says nothing of the constraint. */
  let failure: string | null = null;
  /** True once nothing later in the run changes the result. The run is then not read for it. */
  let done = false;

  const fail = (reason: string): void => {
    failure = reason;
    done = true;
  };

  const hold = (time: number): void => {
    if (done) {
      return;
    }
    if (valueless === null) {
      monitor.observe(time, margins);
      done = monitor.isSettled();
    } else if (time > valueless.time) {
      fail(valueless.reason);
    }
  };

  return {
    id,
    moves: approximate,
    observe(time, frame) {
      if (valueless !== null) {
        // The state with no value stood up to `time`, or is replaced at it.
        hold(time);
      }
      if (done) {
        return;
      }
      // A comparison throws where it has no value. Anything the monitor
      // throws is a fault of its caller, and is not caught.
      try {
        for (let index = 0; index < atoms.length; index += 1) {
          const atom = atoms[index]!;
          reading[index] = marginOf(atom.evaluate(frame), atom.holdsAtZero);
        }
      } catch (error) {
        // The state last read stood up to `time`. Where that alone settles
        // the constraint, nothing reads the state with no value. At time 0
        // no time has passed, so there is nothing to hold.
        if (valueless === null && time > 0) {
          hold(time);
        }
        valueless = {
          time,
          reason: `At time ${time}: ${error instanceof Error ? error.message : String(error)}`,
        };
        return;
      }
      valueless = null;
      const read = reading;
      reading = margins;
      margins = read;
      monitor.observe(time, margins);
      done = monitor.isSettled();
    },
    hold,
    finish(time, forEver) {
      if (done) {
        return;
      }
      if (valueless === null) {
        monitor.finish(time, forEver);
      } else {
        // The run ends in the state that has no value.
        fail(valueless.reason);
      }
    },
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
 * so. A constraint the run has settled, as one is once the run is past the
 * windows it reads, is not read again.
 *
 * A comparison with no value in a state that lasts some time ends the
 * judging of its constraint. A state replaced at the time it came, as one is
 * when a transition fires at once, is not judged.
 *
 * Nothing fires after a deadlock. A constraint that only a firing can change
 * keeps its last value for all time there, so every instant of it is judged.
 * A run stopped at its end time is cut there, and an instant is judged only
 * where the run covers all the constraint reads from it. A value that moves
 * between firings goes on moving after a deadlock, where the run computes
 * nothing more, so a constraint that reads one is judged as on a run cut
 * there.
 */
export const createRunConstraintMonitors = (args: {
  /** The run as its monitors read it: its state and the time it has reached. */
  position: { readonly run: MonteCarloRunState; readonly time: number };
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

  const observe = (fired: boolean): void => {
    const { time } = position;
    for (const entry of fired ? entries : moving) {
      entry.observe(time, frame);
    }
    behind = !fired;
  };
  // The state the run starts from.
  observe(true);

  return {
    observe,
    finish(reason) {
      catchUp();
      for (const entry of entries) {
        entry.finish(position.time, reason === "deadlock" && !entry.moves);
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
