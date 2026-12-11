import { useMutation } from "@apollo/client";
import { useMemo, useState } from "react";

import { Button, Form, TextArea } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";
import { submitExternalInputResponseMutation } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import { useActors } from "../../../../../../../../shared/use-actors";
import { useAuthenticatedUser } from "../../../../../../../shared/auth-info-context";
import { RunGlyph } from "../../shared/run-marks";
import { formatRunTime } from "../../shared/run-times";
import { PanelSection } from "../../shared/side-panel";
import { canAnswer, getAnswerText } from "../run-requests";

import type {
  SubmitExternalInputResponseMutation,
  SubmitExternalInputResponseMutationVariables,
} from "../../../../../../../../graphql/api-types.gen";
import type { RunRequest } from "../run-requests";
import type { ActorEntityUuid, EntityId } from "@blockprotocol/type-system";
import type { ExternalInputResponseWithoutUser } from "@local/hash-isomorphic-utils/flows/types";
import type { ReactNode } from "react";

/* An inset box in needs review's colour, so the question is seen before the step's details. */
const openBox = css({
  display: "flex",
  flexDirection: "column",
  gap: "4",
  p: "3",
  borderRadius: "md",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "status.warning.bd.subtle",
  bg: "status.warning.bg.subtle",
});
const boxHead = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  textStyle: "sm",
  fontWeight: "medium",
  color: "fg.heading",
});
const requestBlock = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
});
const divided = css({
  pt: "4",
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: "status.warning.bd.subtle",
});
const askText = css({ display: "flex", flexDirection: "column", gap: "1" });
const itemLabel = css({ textStyle: "xs", color: "fg.subtle" });
const questionText = css({
  textStyle: "sm",
  fontWeight: "medium",
  color: "fg.heading",
  whiteSpace: "pre-wrap",
});
const contextText = css({
  textStyle: "sm",
  color: "fg.muted",
  whiteSpace: "pre-wrap",
});
const note = css({ textStyle: "sm", color: "fg.subtle" });
const failure = css({ textStyle: "sm", color: "status.error.fg.body" });
const actions = css({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  gap: "2",
});
const said = css({ display: "flex", flexDirection: "column", gap: "2" });
const saidPart = css({ display: "flex", flexDirection: "column", gap: "0.5" });
const saidText = css({
  textStyle: "sm",
  color: "fg.body",
  whiteSpace: "pre-wrap",
});
const closedList = css({ display: "flex", flexDirection: "column", gap: "5" });

/** The names of the people with the accounts, "you" for the viewer's. */
const useNames = (accountIds: ActorEntityUuid[]) => {
  const { authenticatedUser } = useAuthenticatedUser();
  const { actors } = useActors({ accountIds });

  return (accountId: ActorEntityUuid) =>
    accountId === authenticatedUser.accountId
      ? "you"
      : (actors?.find((actor) => actor.accountId === accountId)?.displayName ??
        "someone");
};

/** Which item a request is for, when the step runs once per item. */
const getItemLabel = ({ request: { stepId } }: RunRequest) => {
  const { itemIndex } = parseStepRunId(stepId);

  return itemIndex === undefined ? null : `Item ${itemIndex + 1}`;
};

/**
 * What a request asks, before its form or its answer: its item, and for a decision, its question, context and the
 * entities to look at. A question's own questions show here only `withQuestions`, as its form and its answers show
 * them too.
 */
const Ask = ({
  runRequest,
  renderEntities,
  withQuestions,
}: {
  runRequest: RunRequest;
  renderEntities: (entityIds: EntityId[]) => ReactNode;
  withQuestions: boolean;
}) => {
  const { request } = runRequest;
  const item = getItemLabel(runRequest);
  const questions =
    request.type === "decision"
      ? [request.data.question]
      : withQuestions
        ? request.data.questions
        : [];

  if (!item && questions.length === 0) {
    return null;
  }

  return (
    <div className={askText}>
      {item && <span className={itemLabel}>{item}</span>}
      {questions.map((question, index) => (
        // eslint-disable-next-line react/no-array-index-key -- a request's questions don't change
        <span key={index} className={questionText}>
          {question}
        </span>
      ))}
      {request.type === "decision" && (
        <>
          {request.data.context && (
            <span className={contextText}>{request.data.context}</span>
          )}
          {!!request.data.entityIds?.length &&
            renderEntities(request.data.entityIds)}
        </>
      )}
    </div>
  );
};

type Sending =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; message: string };

/**
 * The form answering a request: a field per question, or for a decision, a comment and a button per choice. It sends
 * the answer at once; the request shows as answered once the run's events record it.
 */
const AnswerForm = ({
  runRequest: { request },
  flowRunEntityId,
}: {
  runRequest: RunRequest;
  flowRunEntityId: EntityId;
}) => {
  const [submit] = useMutation<
    SubmitExternalInputResponseMutation,
    SubmitExternalInputResponseMutationVariables
  >(submitExternalInputResponseMutation);
  const [sending, setSending] = useState<Sending>({ status: "idle" });
  const [answers, setAnswers] = useState<string[]>(() =>
    request.type === "human-input" ? request.data.questions.map(() => "") : [],
  );
  const [comment, setComment] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);

  const send = async (response: ExternalInputResponseWithoutUser) => {
    setSending({ status: "sending" });

    try {
      await submit({ variables: { flowRunEntityId, response } });
      setSending({ status: "sent" });
    } catch (error) {
      setSending({
        status: "failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const locked = sending.status === "sending" || sending.status === "sent";

  return (
    <>
      {request.type === "decision" ? (
        <>
          <Form.Field layout="block" label="Comment">
            <TextArea
              rows={2}
              autoResize
              placeholder="Optional"
              value={comment}
              disabled={locked}
              onChange={setComment}
            />
          </Form.Field>
          <div className={actions}>
            {request.data.choices.map(({ value, label }) => (
              <Button
                key={value}
                size="sm"
                variant="subtle"
                disabled={locked && chosen !== value}
                loading={sending.status === "sending" && chosen === value}
                pressed={sending.status === "sent" && chosen === value}
                onClick={() => {
                  if (locked) {
                    return;
                  }
                  setChosen(value);
                  void send({
                    requestId: request.requestId,
                    type: "decision",
                    data: comment.trim()
                      ? { choice: value, comment: comment.trim() }
                      : { choice: value },
                  });
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <>
          {request.data.questions.map((question, index) => (
            <Form.Field
              // eslint-disable-next-line react/no-array-index-key -- a request's questions don't change
              key={index}
              layout="block"
              label={question}
            >
              <TextArea
                rows={2}
                autoResize
                value={answers[index] ?? ""}
                disabled={locked}
                onChange={(value) =>
                  setAnswers((current) =>
                    current.map((answer, answerIndex) =>
                      answerIndex === index ? value : answer,
                    ),
                  )
                }
              />
            </Form.Field>
          ))}
          <div className={actions}>
            <Button
              size="sm"
              variant="solid"
              disabled={
                sending.status === "sent" ||
                answers.some((answer) => !answer.trim())
              }
              loading={sending.status === "sending"}
              onClick={() => {
                void send({
                  requestId: request.requestId,
                  type: "human-input",
                  data: { answers: answers.map((answer) => answer.trim()) },
                });
              }}
            >
              Submit
            </Button>
          </div>
        </>
      )}
      {sending.status === "sent" && (
        <span role="status" className={note}>
          Sent. The step carries on once the run takes it.
        </span>
      )}
      {sending.status === "failed" && (
        <span role="alert" className={failure}>
          Couldn't send your answer: {sending.message}
        </span>
      )}
    </>
  );
};

/**
 * The step's open requests, pinned at the top of its panel in an inset box. The people asked answer each on its own;
 * others see who it waits on.
 */
export const OpenRequests = ({
  requests,
  flowRunEntityId,
  renderEntities,
}: {
  requests: RunRequest[];
  flowRunEntityId: EntityId;
  renderEntities: (entityIds: EntityId[]) => ReactNode;
}) => {
  const { authenticatedUser } = useAuthenticatedUser();
  const assignees = useMemo(
    () => [
      ...new Set(requests.flatMap(({ request }) => request.assignees ?? [])),
    ],
    [requests],
  );
  const nameOf = useNames(assignees);

  return (
    <section
      className={openBox}
      aria-label={requests.length > 1 ? "Questions" : "Question"}
    >
      <span className={boxHead}>
        <RunGlyph state="needsReview" />
        {requests.length > 1
          ? `Needs review · ${requests.length}`
          : "Needs review"}
      </span>
      {requests.map((runRequest, index) => {
        const { request } = runRequest;
        const answerable = canAnswer(request, authenticatedUser.accountId);

        return (
          <div
            key={request.requestId}
            className={cx(requestBlock, index > 0 && divided)}
          >
            <Ask
              runRequest={runRequest}
              renderEntities={renderEntities}
              withQuestions={!answerable}
            />
            {answerable ? (
              <AnswerForm
                runRequest={runRequest}
                flowRunEntityId={flowRunEntityId}
              />
            ) : (
              <span className={note}>
                {request.assignees?.length
                  ? `Waiting on ${request.assignees.map(nameOf).join(", ")}.`
                  : "No one has been asked to answer it."}
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
};

/** What was said in answer to a request, read-only, or that it went unanswered. */
const Said = ({
  runRequest,
  nameOf,
}: {
  runRequest: RunRequest;
  nameOf: (accountId: ActorEntityUuid) => string;
}) => {
  const { request, answer } = runRequest;

  if (!answer) {
    return (
      <span className={note}>
        Not answered: the run stopped before anyone did.
      </span>
    );
  }

  const { said: answerSaid, resolvedBy, resolvedAt } = answer;
  const by = `${resolvedBy ? `Answered by ${nameOf(resolvedBy)}` : "Answered"} · ${formatRunTime(new Date(resolvedAt), new Date())}`;

  return (
    <div className={said}>
      {request.type === "human-input" && answerSaid?.type === "human-input" ? (
        request.data.questions.map((question, index) => (
          // eslint-disable-next-line react/no-array-index-key -- a request's questions don't change
          <div key={index} className={saidPart}>
            <span className={questionText}>{question}</span>
            <span className={saidText}>
              {answerSaid.answers[index] ?? "No answer"}
            </span>
          </div>
        ))
      ) : (
        <div className={saidPart}>
          <span className={saidText}>{getAnswerText(runRequest)}</span>
          {answerSaid?.type === "decision" && answerSaid.comment && (
            <span className={contextText}>{answerSaid.comment}</span>
          )}
        </div>
      )}
      <span className={note}>{by}</span>
    </div>
  );
};

/** The step's requests no longer open: answered, read-only with what was said, or left when the run stopped. */
export const ClosedRequests = ({
  requests,
  renderEntities,
}: {
  requests: RunRequest[];
  renderEntities: (entityIds: EntityId[]) => ReactNode;
}) => {
  const resolvedBy = useMemo(
    () => [
      ...new Set(requests.flatMap(({ answer }) => answer?.resolvedBy ?? [])),
    ],
    [requests],
  );
  const nameOf = useNames(resolvedBy);

  return (
    <PanelSection title={requests.length > 1 ? "Questions" : "Question"}>
      <div className={closedList}>
        {requests.map((runRequest) => (
          <div key={runRequest.request.requestId} className={requestBlock}>
            <Ask
              runRequest={runRequest}
              renderEntities={renderEntities}
              /* Its answers show its questions, each over what was said, when they can be shown. */
              withQuestions={!runRequest.answer?.said}
            />
            <Said runRequest={runRequest} nameOf={nameOf} />
          </div>
        ))}
      </div>
    </PanelSection>
  );
};
