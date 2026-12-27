/**
 * The interface of the constraint monitor: what other blocks import. What a
 * monitor answers is in `../constraint-results.ts`.
 */

// The monitors of a net, fed from the state of a run.
export { createRunConstraintMonitors } from "./run-monitors";
export type { RunConstraintMonitors } from "./run-monitors";
