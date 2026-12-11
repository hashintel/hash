import { findRunFinishedEvent } from "@local/hash-isomorphic-utils/flows/run-events";

import { isAnsweredByPerson } from "../shared/run-state";

import type { PersonRequestType } from "../shared/run-state";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { FlowRunEvent } from "@local/hash-isomorphic-utils/flows/run-events";
import type {
  ExternalInputRequestSignal,
  ExternalInputResponseWithoutUser,
} from "@local/hash-isomorphic-utils/flows/types";

/** A question a run put to a person, and their answer once given. */
export type RunRequest = {
  /** Its `stepId` is the id of the step run that asked. */
  request: ExternalInputRequestSignal<PersonRequestType>;
  raisedAt: string;
  answer: {
    response: ExternalInputResponseWithoutUser;
    resolvedBy: ActorEntityUuid | null;
    resolvedAt: string;
  } | null;
  /** Not answered while its run is still going, so it can still be. */
  open: boolean;
};

/**
 * The run's requests to people, from its events, in the order they were asked. A request takes the first answer its
 * events record: the events leave out decisions the workflow refused. A run that has finished has no open requests.
 */
export const getRunRequests = (events: FlowRunEvent[]): RunRequest[] => {
  const requestsById = new Map<string, RunRequest>();

  for (const event of events) {
    if (event.kind === "inputRequested") {
      const { request } = event;

      if (isAnsweredByPerson(request) && !requestsById.has(request.requestId)) {
        requestsById.set(request.requestId, {
          request,
          raisedAt: event.occurredAt,
          answer: null,
          open: true,
        });
      }
    } else if (event.kind === "inputResolved") {
      const requested = requestsById.get(event.requestId);

      if (requested && !requested.answer) {
        requested.answer = {
          response: event.response,
          resolvedBy: event.response.resolvedBy ?? null,
          resolvedAt: event.occurredAt,
        };
        requested.open = false;
      }
    }
  }

  const finished = !!findRunFinishedEvent(events);

  return [...requestsById.values()].map((runRequest) =>
    finished ? { ...runRequest, open: false } : runRequest,
  );
};

/** What the request asks, on one line. */
export const getQuestionText = ({ request }: RunRequest) =>
  request.type === "decision"
    ? request.data.question
    : request.data.questions.join(" ");

/** What its answer said, on one line: the choice's label, or the answers to its questions. */
export const getAnswerText = ({ request, answer }: RunRequest) => {
  if (!answer) {
    return null;
  }

  const { response } = answer;

  if (response.type === "decision") {
    const label =
      request.type === "decision"
        ? request.data.choices.find(
            ({ value }) => value === response.data.choice,
          )?.label
        : undefined;

    return label ?? response.data.choice;
  }

  return response.type === "human-input"
    ? response.data.answers.join(" · ")
    : null;
};

/**
 * Whether the account can answer the request, as the API decides: one with assignees takes answers only from them, and
 * one without from anyone who can see the run, except a decision, which then takes none.
 */
export const canAnswer = (
  { type, assignees }: RunRequest["request"],
  accountId: ActorEntityUuid,
) => (assignees ? assignees.includes(accountId) : type !== "decision");
