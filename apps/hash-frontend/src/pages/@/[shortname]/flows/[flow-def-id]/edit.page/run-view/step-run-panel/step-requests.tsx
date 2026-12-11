import { useMutation } from "@apollo/client";
import { useState } from "react";

import { Button, Form, RadioGroup, TextArea } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";
import { submitExternalInputResponseMutation } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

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
  gap: "4",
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
const actions = css({ display: "flex", justifyContent: "flex-end" });
const said = css({ display: "flex", flexDirection: "column", gap: "2" });
const saidPart = css({ display: "flex", flexDirection: "column", gap: "0.5" });
const commentPart = css({ display: "flex", flexDirection: "column", gap: "2" });
const saidText = css({
  textStyle: "sm",
  color: "fg.body",
  whiteSpace: "pre-wrap",
});
const closedList = css({ display: "flex", flexDirection: "column", gap: "5" });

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
 * The form answering a request: a field per question, or for a decision, its choices and a comment. Submit sends the
 * answer at once; the request shows as answered once the run's events record it.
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
  const [choice, setChoice] = useState("");
  const [comment, setComment] = useState("");

  const locked = sending.status === "sending" || sending.status === "sent";
  /* The answer as it stands, once it's complete enough to send. */
  const getResponse = (): ExternalInputResponseWithoutUser | null => {
    const { requestId } = request;

    if (request.type === "decision") {
      return choice
        ? {
            requestId,
            type: "decision",
            data: comment.trim()
              ? { choice, comment: comment.trim() }
              : { choice },
          }
        : null;
    }

    return answers.every((answer) => answer.trim())
      ? {
          requestId,
          type: "human-input",
          data: { answers: answers.map((answer) => answer.trim()) },
        }
      : null;
  };
  const response = getResponse();

  const send = async () => {
    if (!response || locked) {
      return;
    }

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

  return (
    <>
      {request.type === "decision" ? (
        <>
          <RadioGroup
            size="sm"
            aria-label={request.data.question}
            items={request.data.choices}
            value={choice}
            disabled={locked}
            onChange={setChoice}
          />
          <Form.Field layout="block" label="Comment">
            <TextArea
              size="sm"
              placeholder="Optional"
              value={comment}
              disabled={locked}
              onChange={setComment}
            />
          </Form.Field>
        </>
      ) : (
        request.data.questions.map((question, index) => (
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
        ))
      )}
      <div className={actions}>
        <Button
          size="sm"
          variant="solid"
          disabled={!response || sending.status === "sent"}
          loading={sending.status === "sending"}
          onClick={() => {
            void send();
          }}
        >
          Submit
        </Button>
      </div>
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
 * others see who can.
 */
export const OpenRequests = ({
  requests,
  flowRunEntityId,
  nameOf,
  renderEntities,
}: {
  requests: RunRequest[];
  flowRunEntityId: EntityId;
  nameOf: (accountId: ActorEntityUuid) => string;
  renderEntities: (entityIds: EntityId[]) => ReactNode;
}) => {
  const { authenticatedUser } = useAuthenticatedUser();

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
                  ? `Only ${request.assignees.map(nameOf).join(", ")} can answer.`
                  : "No one has been asked to answer it."}
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
};

/**
 * What was said in answer to a request, read-only as its form showed it: a decision's choices with the one chosen and
 * the comment given, or each question over its answer. Or that it went unanswered.
 */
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

  if (request.type === "decision" && answerSaid?.type === "decision") {
    return (
      <>
        <RadioGroup
          size="sm"
          aria-label={request.data.question}
          items={request.data.choices}
          value={answerSaid.choice}
          disabled
          onChange={() => {}}
        />
        {answerSaid.comment && (
          <div className={commentPart}>
            <span className={questionText}>Comment</span>
            <span className={saidText}>{answerSaid.comment}</span>
          </div>
        )}
        <span className={note}>{by}</span>
      </>
    );
  }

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
        </div>
      )}
      <span className={note}>{by}</span>
    </div>
  );
};

/** The step's requests no longer open: answered, read-only with what was said, or left when the run stopped. */
export const ClosedRequests = ({
  requests,
  nameOf,
  renderEntities,
}: {
  requests: RunRequest[];
  nameOf: (accountId: ActorEntityUuid) => string;
  renderEntities: (entityIds: EntityId[]) => ReactNode;
}) => {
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
