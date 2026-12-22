import { isDecisionAnswer, isHumanInputAnswer } from "./input-response-data.js";
import { parseStepRunId } from "./step-run-id.js";

import type { FlowRunStatus } from "../graphql/api-types.gen.js";
import type {
  ClosedInputRequest,
  ExternalInputRequest,
  ExternalInputRequestSignal,
  ExternalInputResponseWithoutUser,
  FlowInputValues,
  StepInput,
  StepOutput,
  StepProgressLog,
} from "./types.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { Status, StatusCode } from "@local/status";

/** A run of a step: the step's id in the definition and, inside `forEach` steps, its item's index in each, outermost first. */
export type FlowRunEventStepRun = { stepId: string; itemPath: number[] };

export type FlowRunEventError = {
  message: string;
  /** The code of the status the run or step failed with, when it gave one. */
  code?: StatusCode;
};

/** A step that failed after its action returned (e.g. an output of the wrong kind). */
export type FlowRunStepError = {
  stepRun: FlowRunEventStepRun;
  error: FlowRunEventError;
};

export const unknownErrorMessage = "Unknown error";

export const toStepRun = (stepRunId: string): FlowRunEventStepRun => {
  const { stepId, itemIndex } = parseStepRunId(stepRunId);

  return { stepId, itemPath: itemIndex === undefined ? [] : [itemIndex] };
};

/**
 * Step errors as the workflow reports them in its result. One without a step id is left out rather than thrown on: the
 * workflow converts them as it ends, where an error would fail its task and keep the run from ending.
 */
export const toStepErrors = (
  stepErrors: Status<{ stepId: string }>[],
): FlowRunStepError[] =>
  stepErrors.flatMap(({ code, message, contents: [stepError] }) =>
    stepError
      ? [
          {
            stepRun: toStepRun(stepError.stepId),
            error: { message: message ?? unknownErrorMessage, code },
          },
        ]
      : [],
  );

export type FlowStepGaveUpReason =
  | "attemptsExhausted" /* every attempt the retry policy allows failed */
  | "nonRetryable" /* the action threw a failure marked non-retryable */
  | "timedOut" /* the action ran out of time to complete */
  | "errorStatus" /* the action completed with a non-OK status */
  | "other";

type FlowRunEventBase = {
  /** `"<eventId>.<index>"`: where the event is in the run's history. */
  position: string;
  /** When it happened, as an ISO string. */
  occurredAt: string;
};

export type FlowRunEvent = FlowRunEventBase &
  (
    | { kind: "runStarted"; flowInputs: FlowInputValues }
    | {
        kind: "stepStarted";
        stepRun: FlowRunEventStepRun;
        /** The step's action definition id, as on `stepSkipped`. */
        stepType: string;
        inputs: StepInput[];
      }
    | {
        kind: "attemptStarted";
        stepRun: FlowRunEventStepRun;
        attempt: number;
        /** Earlier attempts that failed and were retried, which Temporal doesn't record one by one. */
        hiddenAttempts?: { count: number; lastError?: FlowRunEventError };
      }
    | {
        kind: "attemptSucceeded";
        stepRun: FlowRunEventStepRun;
        attempt: number;
        outputs: StepOutput[];
        /** The message of the action's status, if it gave one. */
        message?: string;
      }
    | {
        kind: "attemptFailed";
        stepRun: FlowRunEventStepRun;
        attempt: number;
        error: FlowRunEventError;
        retrying: boolean;
      }
    | {
        kind: "stepGaveUp";
        stepRun: FlowRunEventStepRun;
        attempt: number;
        reason: FlowStepGaveUpReason;
      }
    | { kind: "attemptCancellationRequested"; stepRun: FlowRunEventStepRun }
    | { kind: "attemptCancelled"; stepRun: FlowRunEventStepRun }
    | { kind: "stepSkipped"; stepRun: FlowRunEventStepRun; stepType: string }
    | {
        kind: "forEachStarted";
        stepRun: FlowRunEventStepRun;
        itemCount: number;
      }
    | {
        kind: "inputRequested";
        stepRun: FlowRunEventStepRun;
        request: ExternalInputRequestSignal;
      }
    | {
        kind: "inputResolved";
        /** The step that raised the request, if the request is in the history. */
        requestStepRun?: FlowRunEventStepRun;
        requestId: string;
        response: ExternalInputResponseWithoutUser & {
          resolvedBy?: ActorEntityUuid;
        };
      }
    | {
        /** The run stopped waiting for an answer to a request that had none, which then takes none. */
        kind: "inputClosed";
        requestStepRun: FlowRunEventStepRun;
        requestId: string;
        reason: ClosedInputRequest["reason"];
      }
    | {
        kind: "progressLogged";
        stepRun: FlowRunEventStepRun;
        /** The attempt the log came from, when its signal records it. */
        loggedInAttempt?: number;
        log: StepProgressLog;
      }
    | { kind: "runReset"; fromRunId: string }
    | {
        kind: "runFinished";
        status:
          | FlowRunStatus.Completed
          | FlowRunStatus.Failed
          | FlowRunStatus.Cancelled
          | FlowRunStatus.Terminated
          | FlowRunStatus.TimedOut;
        /** The flow's outputs, when it completed. */
        flowOutputs?: StepOutput[];
        failure?: FlowRunEventError;
        /** Steps that failed after their action returned, when the run records them. */
        stepErrors?: FlowRunStepError[];
      }
  );

type RunFinishedEvent = Extract<FlowRunEvent, { kind: "runFinished" }>;

/** The event for how a run ended, if it has. */
export const findRunFinishedEvent = (
  events: FlowRunEvent[],
): RunFinishedEvent | undefined =>
  events.find(
    (event): event is RunFinishedEvent => event.kind === "runFinished",
  );

/**
 * A run's input requests, from its events, latest first. A request is as its first signal gave it, and once answered
 * has its first response's answer, sender and time, or once the run stopped waiting for one, when and why. An answer
 * the events recorded without the shape its type requires isn't given.
 */
export const getInputRequests = (
  events: FlowRunEvent[],
): ExternalInputRequest[] => {
  const inputRequestsById = new Map<string, ExternalInputRequest>();
  const lastEventIndexByRequestId = new Map<string, number>();

  for (const [index, event] of events.entries()) {
    if (
      event.kind !== "inputRequested" &&
      event.kind !== "inputResolved" &&
      event.kind !== "inputClosed"
    ) {
      continue;
    }

    const requestId =
      event.kind === "inputRequested"
        ? event.request.requestId
        : event.requestId;
    const existingRequest = inputRequestsById.get(requestId);

    lastEventIndexByRequestId.set(requestId, index);

    if (existingRequest?.resolvedAt || existingRequest?.closed) {
      continue;
    }

    if (event.kind === "inputClosed") {
      if (existingRequest) {
        inputRequestsById.set(requestId, {
          ...existingRequest,
          closed: { reason: event.reason, closedAt: event.occurredAt },
        });
      }
    } else if (event.kind === "inputRequested") {
      inputRequestsById.set(requestId, {
        ...event.request,
        raisedAt: event.occurredAt,
      });
    } else {
      const { resolvedBy, type } = event.response;
      const data: unknown = event.response.data;

      inputRequestsById.set(requestId, {
        /* A response whose request isn't in the events has no step, and none of the request's data. */
        ...(existingRequest ?? {
          data: {} as never,
          requestId,
          stepId: "unresolved",
          type,
          raisedAt: "",
        }),
        answers: isHumanInputAnswer(data) ? data.answers : undefined,
        decision: isDecisionAnswer(data) ? data : undefined,
        resolvedAt: event.occurredAt,
        resolvedBy,
      });
    }
  }

  return [...inputRequestsById.values()].sort(
    (left, right) =>
      (lastEventIndexByRequestId.get(right.requestId) ?? 0) -
      (lastEventIndexByRequestId.get(left.requestId) ?? 0),
  );
};

/** A run's input requests that are still waiting for an answer, latest first. A run that has finished has none. */
export const getOpenInputRequests = (
  events: FlowRunEvent[],
): ExternalInputRequest[] =>
  findRunFinishedEvent(events)
    ? []
    : getInputRequests(events).filter(
        ({ resolvedAt, closed }) => !resolvedAt && !closed,
      );
