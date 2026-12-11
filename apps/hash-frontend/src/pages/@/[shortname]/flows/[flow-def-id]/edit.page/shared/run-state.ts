import { FlowRunStatus } from "../../../../../../../graphql/api-types.gen";

import type { FlowRunSummary } from "../../../../../../../graphql/api-types.gen";
import type { StepState } from "./step-states";
import type { ExternalInputRequestSignal } from "@local/hash-isomorphic-utils/flows/types";

/**
 * How the editor and the flows page show a run's status, finer than the API's where it helps, e.g. a run waiting on a
 * person.
 */
export type RunState =
  | "running"
  | "needsReview"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

export type RunTab = "all" | "running" | "completed" | "failed";

/*
 * The older runs table (`pages/shared/flow-tables/flow-run-status.ts`) maps the same statuses more coarsely, with no
 * "needs review" and unknown ones as errored. The two should merge once that table is replaced.
 */
const stateOfStatus: Record<FlowRunStatus, RunState> = {
  [FlowRunStatus.Running]: "running",
  /* The run carries on in a fresh execution with the same parameters, so it's still going. */
  [FlowRunStatus.ContinuedAsNew]: "running",
  [FlowRunStatus.Completed]: "completed",
  [FlowRunStatus.Failed]: "failed",
  /* A run that timed out failed, and reads as one. */
  [FlowRunStatus.TimedOut]: "failed",
  [FlowRunStatus.Cancelled]: "cancelled",
  [FlowRunStatus.Terminated]: "cancelled",
  [FlowRunStatus.Unknown]: "unknown",
  [FlowRunStatus.Unspecified]: "unknown",
};

/** Whether the run is still going, so more of its steps will run and its status will change. */
export const isRunGoing = (status: FlowRunStatus) =>
  stateOfStatus[status] === "running";

/** Whether a person answers each type of request: the browser plugin answers those for web pages. */
const answeredByPerson = {
  "human-input": true,
  decision: true,
  "get-urls-html-content": false,
} as const satisfies Record<ExternalInputRequestSignal["type"], boolean>;

type RequestType = keyof typeof answeredByPerson;

export type PersonRequestType = {
  [Type in RequestType]: (typeof answeredByPerson)[Type] extends true
    ? Type
    : never;
}[RequestType];

/** Whether a person answers the request, so a run waiting on it needs review. */
export const isAnsweredByPerson = <Request extends ExternalInputRequestSignal>(
  request: Request,
): request is Extract<Request, { type: PersonRequestType }> =>
  answeredByPerson[request.type];

export const getRunState = ({
  status,
  openInputRequests,
}: Pick<FlowRunSummary, "status" | "openInputRequests">): RunState => {
  const state = stateOfStatus[status];

  return state === "running" && openInputRequests.some(isAnsweredByPerson)
    ? "needsReview"
    : state;
};

/**
 * Each state's name, and the tab it counts in, in the order a status sort puts them: the ones that need a look first.
 * A run whose status is unknown is in no tab but All, rather than counted as a failure it may not be.
 */
export const runStates: Record<
  RunState,
  { label: string; tab: Exclude<RunTab, "all"> | null }
> = {
  failed: { label: "Failed", tab: "failed" },
  cancelled: { label: "Cancelled", tab: "failed" },
  unknown: { label: "Unknown", tab: null },
  needsReview: { label: "Needs review", tab: "running" },
  running: { label: "Running", tab: "running" },
  completed: { label: "Done", tab: "completed" },
};

export const runStatesByUrgency = Object.keys(runStates) as RunState[];

/** A run's mark, from the same set as its steps'. It has none of its own for a cancelled run, so takes skipped's. */
export const runStateMarks: Record<RunState, StepState> = {
  running: "running",
  needsReview: "needsReview",
  completed: "done",
  failed: "failed",
  cancelled: "skipped",
  unknown: "notReached",
};
