import {
  condition,
  proxyActivities,
  proxySinks,
  setHandler,
  upsertMemo,
  workflowInfo,
} from "@temporalio/workflow";

import {
  getAcceptedDecision,
  getDecisionOutputs,
} from "@local/hash-isomorphic-utils/flows/decision-request";
import { externalInputResponseSignal } from "@local/hash-isomorphic-utils/flows/signals";
import { StatusCode } from "@local/status";

import {
  externalInputRequestSignal,
  getExternalInputResponseQuery,
  maxInputRequestLength,
} from "../input-request-signals.js";

import type { SentrySinks } from "../../temporal/sinks/sentry.js";
import type { createCommonFlowActivities } from "./common-activities.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type {
  ClosedInputRequest,
  ExternalInputRequest,
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
  StepOutput,
} from "@local/hash-isomorphic-utils/flows/types";
import type { Status } from "@local/status";

const sinks = proxySinks<SentrySinks>();

/** The most requests one save sends, as JSON characters: two of the longest, still under Temporal's message limit. */
const maxSavedRequestsLength = 2 * maxInputRequestLength;

/** Whether a decision's time to answer is up, by the workflow's clock, which takes no answer from then on. */
const hasExpired = ({ expiresAt }: ExternalInputRequestSignal) =>
  expiresAt !== undefined && Date.parse(expiresAt) <= Date.now();

/** Retried until it succeeds, as lists show a run's open input requests only once they're saved. */
const { saveOpenInputRequestsActivity } = proxyActivities<
  ReturnType<typeof createCommonFlowActivities>
>({
  startToCloseTimeout: "60 second",
  retry: {
    maximumInterval: "1 minute",
  },
});

/**
 * Handle requests from activities for external input (e.g. human input, HTML from a browser authenticated with a
 * site).
 *
 * The process by which these requests and responses occur is:
 * 1. Activity sends a Signal to the Workflow requesting data from the outside world when it encounters a need for it
 * 2. The outside world is polling for these requests (resolved by finding the signals in the event history, for now)
 * 3. The outside world sends a Signal back to the Workflow with the requested data
 * 4. The Workflow allows the response to be accessed via a Query
 *
 * The requests that haven't been answered are saved on the run's entity as they change, for lists of runs to show.
 */
export const setInputRequestHandlers = ({
  userAuthentication,
}: {
  userAuthentication: { actorId: ActorEntityUuid };
}) => {
  const externalInputRequestsById = new Map<
    string,
    {
      request: ExternalInputRequestSignal;
      raisedAt: string;
      response?: ExternalInputResponseSignal;
      /** Set once the run stops waiting for an answer it didn't get, after which it takes none. */
      closed?: ClosedInputRequest;
    }
  >();

  let savingOpenInputRequests = Promise.resolve();
  let openInputRequestsSaveQueued = false;

  /**
   * Saves happen one at a time, each with the requests open when it starts, so a save queued behind another covers
   * every change made in the meantime.
   */
  const saveOpenInputRequests = () => {
    if (openInputRequestsSaveQueued) {
      return;
    }

    openInputRequestsSaveQueued = true;

    savingOpenInputRequests = savingOpenInputRequests.then(async () => {
      openInputRequestsSaveQueued = false;

      const openInputRequests: ExternalInputRequest[] = [
        ...externalInputRequestsById.values(),
      ]
        .filter(({ response, closed }) => !response && !closed)
        .map(({ request, raisedAt }) => ({ ...request, raisedAt }))
        .reverse();

      /*
       * Sent in parts that each fit in one Temporal message, the first replacing the requests saved and the rest adding
       * to them. A request is never longer than a part (see `maxInputRequestLength`).
       */
      let part: ExternalInputRequest[] = [];
      let partLength = 0;
      const parts = [part];

      for (const openInputRequest of openInputRequests) {
        const length = JSON.stringify(openInputRequest).length;

        if (partLength + length > maxSavedRequestsLength && partLength > 0) {
          part = [];
          partLength = 0;
          parts.push(part);
        }

        part.push(openInputRequest);
        partLength += length;
      }

      try {
        for (const [index, partToSave] of parts.entries()) {
          await saveOpenInputRequestsActivity({
            openInputRequests: partToSave,
            append: index > 0,
            temporalWorkflowId: workflowInfo().workflowId,
            userAuthentication,
          });
        }
      } catch (error) {
        sinks.sentry.captureException(error);
      }
    });
  };

  setHandler(
    externalInputRequestSignal,
    (request: ExternalInputRequestSignal) => {
      if (!externalInputRequestsById.has(request.requestId)) {
        externalInputRequestsById.set(request.requestId, {
          request,
          raisedAt: new Date().toISOString(),
        });
        saveOpenInputRequests();
      }
    },
  );

  setHandler(
    externalInputResponseSignal,
    (response: ExternalInputResponseSignal) => {
      const { requestId } = response;
      const inputRequestRecord = externalInputRequestsById.get(requestId);

      if (!inputRequestRecord) {
        /**
         * It's not clear in what circumstances this will happen, and we can't do much about it,
         * but we should log it to be aware if it is happening.
         */
        sinks.sentry.captureException(
          new Error(
            `Received response for external input request ${requestId}, but no record of request was found`,
          ),
        );
        return;
      }

      if (response.type !== inputRequestRecord.request.type) {
        sinks.sentry.captureException(
          new Error(
            `Response for external input request ${requestId} has type ${response.type}, but expected ${inputRequestRecord.request.type}`,
          ),
        );
        return;
      }

      /*
       * A request keeps the first answer it takes, as its events show. A decision takes only an answer it accepts, and
       * none once it has expired or the run has stopped waiting for one. Expiry is checked here too, as the timer starts
       * only once the step's activity completes, which a retry can delay past the time to answer.
       */
      if (
        inputRequestRecord.response ||
        (inputRequestRecord.request.type === "decision" &&
          (inputRequestRecord.closed ||
            hasExpired(inputRequestRecord.request) ||
            !getAcceptedDecision(inputRequestRecord.request, response)))
      ) {
        return;
      }

      inputRequestRecord.response = response;

      /* The run's events take a decision from here, as the workflow may refuse an answer or never get to it. */
      if (response.type === "decision") {
        upsertMemo({ answeredInputRequest: response });
      }
      saveOpenInputRequests();
    },
  );

  setHandler(getExternalInputResponseQuery, ({ requestId }) => {
    const inputRequestRecord = externalInputRequestsById.get(requestId);
    if (!inputRequestRecord) {
      /**
       * We can throw an error here to crash the activity, since it is waiting for a response it will never receive.
       *
       */
      throw new Error(
        `Received query for response to external input request ${requestId}, but no record of request was found`,
      );
    }

    return inputRequestRecord.response ?? null;
  });

  /**
   * Stops waiting for an answer to a request that hasn't had one, and records that in the run's memo. Each update holds
   * only this closure, replacing the one before: the run's history keeps every update, so repeating the earlier ones
   * would grow it quadratically.
   */
  const closeRequest = (
    requestId: string,
    reason: ClosedInputRequest["reason"],
  ) => {
    const inputRequestRecord = externalInputRequestsById.get(requestId);

    if (
      !inputRequestRecord ||
      inputRequestRecord.response ||
      inputRequestRecord.closed
    ) {
      return;
    }

    inputRequestRecord.closed = {
      requestId,
      reason,
      closedAt: new Date().toISOString(),
    };
    upsertMemo({ closedInputRequest: inputRequestRecord.closed });
    saveOpenInputRequests();
  };

  return {
    /**
     * The outputs of a step whose activity raised a `decision` request with the step run's id (see
     * `ActionDefinition.awaitsDecision`), once the request takes an answer, or a failure if it expires first.
     *
     * It waits on a timer in the workflow rather than in an activity, so a wait of days holds no worker and survives
     * workers restarting. A run that's cancelled while it waits rejects.
     */
    waitForDecision: async ({
      stepRunId,
      expiredMessage,
    }: {
      stepRunId: string;
      expiredMessage: string;
    }): Promise<Status<{ outputs: StepOutput[] }>> => {
      const inputRequestRecord = externalInputRequestsById.get(stepRunId);

      if (inputRequestRecord?.request.type !== "decision") {
        return {
          code: StatusCode.Internal,
          message: `The step raised no decision request ${stepRunId}`,
          contents: [],
        };
      }

      const { request } = inputRequestRecord;
      const answered = () => inputRequestRecord.response !== undefined;
      const expiresAt =
        request.expiresAt === undefined
          ? undefined
          : Date.parse(request.expiresAt);

      if (expiresAt === undefined) {
        await condition(answered);
      } else if (!answered() && expiresAt > Date.now()) {
        /* Only for a time still to come: `condition` takes a timeout of 0 to mean none. */
        await condition(answered, expiresAt - Date.now());
      }

      /* An answer that arrives with the timer arrives too late, as the request has expired by then. */
      const { response } = inputRequestRecord;

      if (response?.type !== "decision") {
        closeRequest(stepRunId, "expired");

        return {
          code: StatusCode.DeadlineExceeded,
          message: expiredMessage,
          contents: [],
        };
      }

      return {
        code: StatusCode.Ok,
        contents: [{ outputs: getDecisionOutputs(request, response) }],
      };
    },
    closeRequest,
  };
};

export type InputRequests = ReturnType<typeof setInputRequestHandlers>;
