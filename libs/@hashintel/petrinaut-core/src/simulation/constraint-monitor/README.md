---
layer: core.simulation.constraint-monitor
role: Judges the constraints of a net on one run while the run is computed, from the margins of their comparisons at each state the run reaches
---

# Constraint monitor

A constraint of a net is a condition a run is meant to keep: `ALWAYS(Stock >= 0)`, `EVENTUALLY[0, 30](Queue = 0)`. This folder says whether one run keeps it and by how much, while the run is computed.

## From a constraint to a verdict

```text
"ALWAYS(Stock >= 0)"                      text, in SDCPN.constraints
  -> analyzeExpression                     ../../expression/
ConstraintProgram { atoms, formula }
  -> compileHirArtifacts                   ../../hir/compile.ts
HirConstraintArtifact                      one program per comparison
  -> planConstraint                        plan.ts
ConstraintPlan                             nodes, each with its delay
  -> createConstraintMonitor               monitor.ts
ConstraintVerdict { holds, margin, at }
```

| File                            | What it holds                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `margin.ts`                     | Computing with margins, and how a margin of zero says whether it holds.                                                    |
| `plan.ts`                       | `planConstraint`: the formula as nodes in the order a monitor computes them, or the reason no monitor judges it.           |
| `monitor.ts`                    | `createConstraintMonitor`: one constraint on one run, from the margins of its comparisons.                                 |
| `run-monitors.ts`               | `createRunConstraintMonitors`: the monitors of a net, fed from the state of a run. It is what a worker calls.              |
| `judge-signals.test-helpers.ts` | `judgeSignals`: the definition, computed on whole signals with no regard for cost. The tests check the monitor against it. |

## Interface

Other blocks import `index.ts`:

- `createRunConstraintMonitors({ position, constraints, artifacts, places })` builds the monitors of a net on a run. Whoever advances the run calls `observe(fired)` after each advance, `finish(reason)` at the end, and `read()` for the results.

What `read()` answers is in `../constraint-results.ts`: `ConstraintRunResults` is what a run says of the constraints of its net, here by constraint id. Each `ConstraintRunResult` is a `ConstraintVerdict` with its `MarginBounds`, or a `ConstraintUnjudged` with the reason. The types are outside this folder because a simulator answers them however it judges.

## What is judged

**A margin, and a verdict from it.** A comparison has a margin: how far it is from changing sides. `Stock >= 20` has the margin `Stock - 20`, above zero where it holds and below where it does not. The rest of a constraint computes on margins:

| Written                   | Margin                                                                          |
| ------------------------- | ------------------------------------------------------------------------------- |
| `a and b`                 | The lesser of the two.                                                          |
| `a or b`                  | The greater of the two.                                                         |
| `not a`                   | The margin of `a`, negated.                                                     |
| `ALWAYS(a)`               | The least margin of `a` from the instant judged on.                             |
| `EVENTUALLY(a)`           | The greatest.                                                                   |
| `ALWAYS[from, to](a)`     | The least between `from` and `to` after the instant judged, both ends included. |
| `EVENTUALLY[from, to](a)` | The greatest there.                                                             |

A constraint holds on a run where its margin at time 0 is above zero.

**A margin of zero.** `a <= b` holds where the two are equal and `a < b` does not, and both have the margin `b - a` there. The sign of the zero says which: `0` holds and `-0` does not. Negation turns one into the other, and of the two zeros `Math.min` gives `-0` and `Math.max` gives `0`, which is what `and`, `or`, `ALWAYS` and `EVENTUALLY` need. `marginOf` gives a comparison its zero, and `holdsAt`, `failsAt` and `atMost` read one. `0 === -0`, so nothing else compares two margins.

**Every instant of the run.** Time is continuous. A state holds from the instant the run reaches it until the next one, and each instant in between is judged, also one no observation falls on. `ALWAYS(EVENTUALLY[0, 5](Queue = 0))` fails just after the queue fills where it stays full for longer than 5, whatever the times of the states.

**A condition with no `ALWAYS` and no `EVENTUALLY`** is a condition on one instant, and a constraint written that way is meant at every instant: `Stock >= 0` is judged as `ALWAYS(Stock >= 0)`. A constraint that has one is judged as it is written, so a condition outside every `ALWAYS` and `EVENTUALLY` is read at time 0: `ALWAYS(Stock >= 0) and Backlog = 0` asks for an empty backlog at the start.

**A state that lasts no time is not judged.** Of two states at one time, the later one stands.

**The end of the run.** Nothing fires after a deadlock. A constraint that only a firing can change keeps its last value for all time there, so every instant of it is judged. A run stopped at its end time is cut there. An instant of a cut run is judged only where the run covers all the constraint reads from it: `ALWAYS(EVENTUALLY[0, 5](Queue = 0))` on a run cut at 20 judges the instants up to 15. A window read at the start of the run is judged on the part of it the run covers: `EVENTUALLY[0, 30](Queue = 0)` on that run holds where the queue was empty at some instant before 20, and has no verdict where it was not.

**A deadlock and a value that moves.** A value that moves between two firings goes on moving after a deadlock, where the run computes nothing more. A constraint that reads one is judged as on a run cut at the deadlock.

**An `ALWAYS` or an `EVENTUALLY` with no window is the outermost one.** It has one value for the run, known when the run has ended, so nothing that reads a run can contain it. `planConstraint` refuses `ALWAYS(EVENTUALLY(Queue = 0))` with the reason. `and`, `or` and `not` can join several, as in `ALWAYS(a) and EVENTUALLY(b)`.

**A value that moves between two events** is held from one observation to the next like any other, so the verdict is that of the run as it was observed. A result says so with `approximate`. It is true where a comparison reads a real attribute of a place with dynamics, which follows its differential equation between two firings. The run is observed where an advance of its stepper ends: at each firing and, between two firings, about every 0.1 of simulated time. What the value does between two observations is not seen, so a crossing shorter than that can be missed.

## The verdict

```ts
const planned = planConstraint(formula); // ALWAYS(atom 0)
if (planned.ok) {
  const monitor = createConstraintMonitor(planned.plan);
  monitor.observe(0, [3]); // the margins of the comparisons from time 0 on
  monitor.observe(2, [-1]);
  monitor.observe(4, [2]);
  monitor.read(); // { holds: false, margin: { lo: -Infinity, hi: -1 }, at: 2 }
  monitor.finish(5, false); // cut at 5
  monitor.read(); // { holds: false, margin: { lo: -1, hi: -1 }, at: 2 }
}
```

`margin` is a pair of bounds that only narrow as the run goes on, and the two are equal once the run has settled the constraint. `holds` is null while zero lies between them. An `ALWAYS` read at the start of the run fails at the first instant its condition fails. It holds once the run is past its window, and only when the run has ended where it has none. An `EVENTUALLY` is the other way round. `at` is that first instant, where one instant settles the constraint.

`ALWAYS[0, 100](Stock >= 0)` on a run that goes below zero at 15 fails from then on, with `at: 15`, and its margin is exact once the run is past 100. A constraint with a window and no part that reads to the end of the run is settled once the run is past its windows: `isSettled()` says so, and no later state changes what `read()` gives.

An observation counts once time has moved past it or the run has ended, since a later state at the same time replaces it. A verdict therefore follows the state that decides it by one observation.

## What a monitor keeps

A node of a plan has a delay: how long after an instant its value there is known. A comparison has none, and a window adds its `to` to the delay of what it reads. A node computes its value from the points its inputs have settled and drops a point once it has read it.

A window keeps only the points that can still be its least or greatest value, each better than the one behind it. A point enters once and leaves once, so the cost of an observation does not grow with the length of the window. What a monitor holds stays within what its windows cover, however long the run: `pointCount` reports it.

A window the constraint reads at the start of the run only, as `EVENTUALLY[0, 30](Queue = 0)` is, and under `and`, `or` and `not` too, has one value for the run. `planConstraint` gives it an `overRun` node between its two bounds, which keeps the least or greatest margin seen there and no point. Inside another `ALWAYS` or `EVENTUALLY` a window is read from every instant, and is a `window` node.

## Where it runs

`compileHirArtifacts` compiles each comparison of a constraint as the metric that gives its margin and puts them, with the formula, in `HirArtifacts.constraints`. A constraint that does not compile is no failure of the net. It carries the reason, the run reports it as `unjudged`, and everything else runs.

The event simulation worker builds the monitors of the net when a run starts, tells them of each advance of its stepper, and ends them with the reason the run ended for. What they say goes to the host in `constraints` messages and is read from `EventSimulation.constraints`, by constraint id. A single run of either JavaScript simulator is judged this way, since both run in that worker.

`simulate` of the compiled model in `../compiled-model.ts` does the same in the calling thread, without a worker: it builds the monitors, advances a stepper to the end of the run and returns what they say, by constraint name.

`createRunConstraintMonitors` reads a comparison where the run stands, through one view of the run's buffers, so an observation builds nothing. `observe(fired)` takes whether a transition fired in the advance. A constraint whose comparisons change only when a transition fires is read after the firings alone. An advance that fired nothing leaves its monitor as it is, and the monitor is told how far the run went before a result is read or the run ends. An observation that repeats the one before only says that time went on, so the verdict is the one the monitor would give had it been given every advance. A constraint with a value that moves between two firings is read at every advance. A constraint the run has settled is not read again.

A comparison with no value in a state of the run, as `Shipped / Ordered < 1` has where nothing is ordered, ends the judging of that constraint: the result is `unjudged`, with the comparison's error and the time of that state. A window does not narrow this: `ALWAYS[5, 10](1 / Stock > 0)` is unjudged where `Stock` is 0 for some time at the start, though the window opens later. Two states are left out of this. A state that lasts no time is not judged, with or without a value: one that a transition firing at once replaces at the same time says nothing. A constraint the run has settled keeps its verdict, whatever a later state gives.

## A constraint with no verdict

A result that is `unjudged` says why twice: a `code` to branch on and a `reason` to show.

| Code              | Why there is no verdict                                                | Who says it                                |
| ----------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `simulator`       | What computes the run judges no constraint.                            | `constraintsUnjudgedBy`, from the manifest |
| `not-compiled`    | The text of the constraint does not compile.                           | The run, for that constraint               |
| `not-monitorable` | It compiles, and no monitor judges its form: `planConstraint` refuses. | The run, for that constraint               |
| `no-value`        | A comparison had no value in a state that lasts some time.             | The run, for that constraint, from then on |

**A simulator says what it judges in its manifest.** `judgesConstraints` names which of its two products, a single run and an experiment, come with a result for each constraint. `constraintsUnjudgedBy(manifest, product)` in `../../simulators/` gives the `simulator` reason for a product that judges none, or null. It reads the manifest alone, so a host knows before it loads the simulator or starts anything.

**No simulator refuses a net for its constraints.** A constraint is something a run is read against. A net with constraints still runs on a simulator that judges none, and whoever needs verdicts asks `constraintsUnjudgedBy` first.

## What is not built

- The runs of an experiment are not judged, so no simulator says it judges an experiment. `createStepperRunDriverFactory` in `../steppers/` is where their monitors would read a run.
- No simulator on the GPU judges a constraint.
- `UNTIL` and the functions over the past have no node.
