/**
 * The interface of the constraint monitor: what other blocks import. What a
 * monitor answers is in `../constraint-results.ts`.
 */

// The monitors of a net, fed from the state of a run.
export { createRunConstraintMonitors } from "./run-monitors";
export type { MonitoredRun, RunConstraintMonitors } from "./run-monitors";

// One constraint on one run, from the margins of its comparisons.
export { createConstraintMonitor } from "./monitor";
export type { ConstraintMonitor } from "./monitor";
export { planConstraint } from "./plan";
export type { ConstraintPlan, ConstraintPlanResult } from "./plan";
