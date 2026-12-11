import { findRunFinishedEvent } from "@local/hash-isomorphic-utils/flows/run-events";

import { isAnsweredByPerson } from "../shared/run-state";

import type { PersonRequestType } from "../shared/run-state";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { FlowRunEvent } from "@local/hash-isomorphic-utils/flows/run-events";
import type { ExternalInputRequestSignal } from "@local/hash-isomorphic-utils/flows/types";

/** What a person said in answer to a request, in the form its request's type takes. */
type Said =
  | { type: "human-input"; answers: string[] }
  | { type: "decision"; choice: string; comment?: string };

/** A question a run put to a person, and their answer once given. */
export type RunRequest = {
  /** Its `stepId` is the id of the step run that asked. */
  request: ExternalInputRequestSignal<PersonRequestType>;
  raisedAt: string;
  answer: {
    /** `null` if what was recorded isn't in the form the request takes, so it can't be shown. */
    said: Said | null;
    resolvedBy: ActorEntityUuid | null;
    resolvedAt: string;
  } | null;
  /** Not answered while its run is still going, so it can still be. */
  open: boolean;
};

/**
 * A recorded response as an answer to the request, if it is one. A response is recorded as its sender gave it, and
 * only a decision's is checked before then, so nothing about its shape is assumed: what's shown from it would
 * otherwise throw for everyone who opens the run.
 */
const readSaid = (
  request: RunRequest["request"],
  response: unknown,
): Said | null => {
  if (typeof response !== "object" || response === null) {
    return null;
  }

  const { type, data } = response as { type?: unknown; data?: unknown };

  if (type !== request.type || typeof data !== "object" || data === null) {
    return null;
  }

  const { answers, choice, comment } = data as {
    answers?: unknown;
    choice?: unknown;
    comment?: unknown;
  };

  if (request.type === "human-input") {
    return Array.isArray(answers) &&
      (answers as unknown[]).every(
        (answer): answer is string => typeof answer === "string",
      )
      ? { type: "human-input", answers }
      : null;
  }

  if (typeof choice !== "string") {
    return null;
  }

  return typeof comment === "string"
    ? { type: "decision", choice, comment }
    : { type: "decision", choice };
};

/**
 * The run's requests to people, from its events, in the order they were asked. A request takes the first answer its
 * events record: the events leave out decisions the workflow refused. A run that has finished has no open requests.
 */
export const getRunRequests = (events: FlowRunEvent[]): RunRequest[] => {
  const asked = new Map<string, Pick<RunRequest, "request" | "raisedAt">>();
  const resolved = new Map<
    string,
    Extract<FlowRunEvent, { kind: "inputResolved" }>
  >();

  for (const event of events) {
    if (event.kind === "inputRequested") {
      const { request } = event;

      if (isAnsweredByPerson(request) && !asked.has(request.requestId)) {
        asked.set(request.requestId, { request, raisedAt: event.occurredAt });
      }
    } else if (
      event.kind === "inputResolved" &&
      !resolved.has(event.requestId)
    ) {
      resolved.set(event.requestId, event);
    }
  }

  const finished = !!findRunFinishedEvent(events);

  return [...asked.values()].map((runRequest) => {
    const event = resolved.get(runRequest.request.requestId);
    const resolvedBy: unknown = event?.response.resolvedBy;

    return {
      ...runRequest,
      answer: event
        ? {
            said: readSaid(runRequest.request, event.response),
            resolvedBy:
              typeof resolvedBy === "string"
                ? (resolvedBy as ActorEntityUuid)
                : null,
            resolvedAt: event.occurredAt,
          }
        : null,
      open: !event && !finished,
    };
  });
};

/** What the request asks, on one line. */
export const getQuestionText = ({ request }: RunRequest) =>
  request.type === "decision"
    ? request.data.question
    : request.data.questions.join(" ");

/** What its answer said, on one line: the choice's label, or the answers to its questions. `null` if it has none. */
export const getAnswerText = ({ request, answer }: RunRequest) => {
  if (!answer) {
    return null;
  }

  const { said } = answer;

  if (!said) {
    return "Answer can't be shown";
  }

  if (said.type === "human-input") {
    return said.answers.join(" · ");
  }

  const label =
    request.type === "decision"
      ? request.data.choices.find(({ value }) => value === said.choice)?.label
      : undefined;

  return label ?? said.choice;
};

/**
 * Whether the account can answer the request, as the API decides: one with assignees takes answers only from them, and
 * one without from anyone who can see the run, except a decision, which then takes none.
 */
export const canAnswer = (
  { type, assignees }: RunRequest["request"],
  accountId: ActorEntityUuid,
) => (assignees ? assignees.includes(accountId) : type !== "decision");
