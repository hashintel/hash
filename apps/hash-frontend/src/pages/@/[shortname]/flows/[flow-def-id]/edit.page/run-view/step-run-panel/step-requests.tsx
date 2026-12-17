import { useMutation } from "@apollo/client";
import { upperFirst } from "lodash";
import { useState } from "react";

import { Button, Form, RadioGroup, TextArea } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { canAnswerInputRequest } from "@local/hash-isomorphic-utils/flows/can-answer-input-request";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";
import { submitExternalInputResponseMutation } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import { useAuthenticatedUser } from "../../../../../../../shared/auth-info-context";
import { RunGlyph } from "../../shared/run-marks";
import { formatRunTime } from "../../shared/run-times";
import { PanelSection } from "../../shared/side-panel";
import { getFirstExpiry } from "../run-requests";

import type {
  SubmitExternalInputResponseMutation,
  SubmitExternalInputResponseMutationVariables,
} from "../../../../../../../../graphql/api-types.gen";
import type { RunRequest } from "../run-requests";
import type { ActorEntityUuid, EntityId } from "@blockprotocol/type-system";
import type { ExternalInputResponseWithoutUser } from "@local/hash-isomorphic-utils/flows/types";
import type { ReactNode } from "react";

const reviewTitle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1",
});
const review = css({ display: "flex", flexDirection: "column", gap: "3" });
const facts = css({
  display: "grid",
  /* One column of names, as wide as the design prototype's, so every value starts at the same place. */
  gridTemplateColumns: "minmax(88px, 30%) minmax(0, 1fr)",
  columnGap: "2",
  rowGap: "3",
  m: "0",
});
const factName = css({ textStyle: "sm", color: "fg.muted" });
const factValue = css({ m: "0", textStyle: "sm", color: "fg.heading" });
const requestBlock = css({
  display: "flex",
  flexDirection: "column",
  gap: "4",
});
const divided = css({
  pt: "4",
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: "bd.subtle",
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
const getItemLabel = ({ stepId }: RunRequest) => {
  const { itemIndex } = parseStepRunId(stepId);

  return itemIndex === undefined ? null : `Item ${itemIndex + 1}`;
};

/**
 * What a request asks, before its form or its answer: its item, and for a decision, its question, context and the
 * entities to look at. A question's own questions show here only `withQuestions`, as its form and its answers show
 * them too.
 */
const Ask = ({
  request,
  renderEntities,
  withQuestions,
}: {
  request: RunRequest;
  renderEntities: (entityIds: EntityId[]) => ReactNode;
  withQuestions: boolean;
}) => {
  const item = getItemLabel(request);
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
  request,
  flowRunEntityId,
}: {
  request: RunRequest;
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
 * The step's open requests, in a Review section at the top of its panel in place of its status: who it waits on and
 * when it asked, then a form for each request the viewer was asked. Others see only who it waits on.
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

  const now = new Date();
  const waitingOn = [
    ...new Set(requests.flatMap(({ assignees }) => assignees ?? [])),
  ].map(nameOf);
  /* The first to ask, for a step that runs per item. */
  const [askedAt] = requests.map(({ raisedAt }) => raisedAt).toSorted();
  const expiry = getFirstExpiry(requests, now);
  const answerable = requests.filter((request) =>
    canAnswerInputRequest(request, authenticatedUser.accountId),
  );

  return (
    <PanelSection
      title={
        <span className={reviewTitle}>
          Review
          <RunGlyph state="needsReview" />
        </span>
      }
    >
      <div className={review}>
        <dl className={facts}>
          {waitingOn.length > 0 && (
            <>
              <dt className={factName}>Waiting on</dt>
              {/* The viewer's own name is "you". */}
              <dd className={factValue}>{upperFirst(waitingOn.join(", "))}</dd>
            </>
          )}
          {askedAt && (
            <>
              <dt className={factName}>Asked</dt>
              <dd className={factValue}>
                {formatRunTime(new Date(askedAt), now)}
              </dd>
            </>
          )}
          {expiry && (
            <>
              <dt className={factName}>
                {expiry.expired ? "Expired" : "Expires"}
              </dt>
              <dd className={factValue}>
                {formatRunTime(expiry.expiresAt, now)}
              </dd>
            </>
          )}
        </dl>
        {answerable.map((request, index) => (
          <div
            key={request.requestId}
            className={cx(requestBlock, index > 0 && divided)}
          >
            <Ask
              request={request}
              renderEntities={renderEntities}
              withQuestions={false}
            />
            <AnswerForm request={request} flowRunEntityId={flowRunEntityId} />
          </div>
        ))}
        {/* The API takes no answer to a decision that names no one. */}
        {requests.some(
          ({ type, assignees }) => type === "decision" && !assignees,
        ) && <span className={note}>No one has been asked to answer it.</span>}
      </div>
    </PanelSection>
  );
};

/** Why a run stopped waiting for an answer to a request, after "Not answered:". */
const closedReasons: Record<
  NonNullable<RunRequest["closed"]>["reason"],
  string
> = {
  expired: "it expired",
  stepFailed: "its step failed",
};

/**
 * What was said in answer to a request, read-only as its form showed it: a decision's choices with the one chosen and
 * the comment given, or each question over its answer. Or that it went unanswered, and why.
 */
const Said = ({
  request,
  nameOf,
}: {
  request: RunRequest;
  nameOf: (accountId: ActorEntityUuid) => string;
}) => {
  const { closed, resolvedAt, resolvedBy } = request;

  if (closed) {
    return (
      <span className={note}>
        Not answered: {closedReasons[closed.reason]} ·{" "}
        {formatRunTime(new Date(closed.closedAt), new Date())}
      </span>
    );
  }

  if (!resolvedAt) {
    return (
      <span className={note}>
        Not answered: the run stopped before anyone did.
      </span>
    );
  }

  const by = `${resolvedBy ? `Answered by ${nameOf(resolvedBy)}` : "Answered"} · ${formatRunTime(new Date(resolvedAt), new Date())}`;

  if (request.type === "decision" && request.decision) {
    return (
      <>
        <RadioGroup
          size="sm"
          aria-label={request.data.question}
          items={request.data.choices}
          value={request.decision.choice}
          disabled
          onChange={() => {}}
        />
        {request.decision.comment && (
          <div className={commentPart}>
            <span className={questionText}>Comment</span>
            <span className={saidText}>{request.decision.comment}</span>
          </div>
        )}
        <span className={note}>{by}</span>
      </>
    );
  }

  const { answers } = request;

  return (
    <div className={said}>
      {request.type === "human-input" && answers ? (
        request.data.questions.map((question, index) => (
          // eslint-disable-next-line react/no-array-index-key -- a request's questions don't change
          <div key={index} className={saidPart}>
            <span className={questionText}>{question}</span>
            <span className={saidText}>{answers[index] ?? "No answer"}</span>
          </div>
        ))
      ) : (
        <div className={saidPart}>
          <span className={saidText}>Answer can't be shown</span>
        </div>
      )}
      <span className={note}>{by}</span>
    </div>
  );
};

/**
 * The step's requests no longer open: answered, read-only with what was said, or left unanswered when they closed or
 * the run stopped.
 */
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
        {requests.map((request) => (
          <div key={request.requestId} className={requestBlock}>
            <Ask
              request={request}
              renderEntities={renderEntities}
              /* Its answers show its questions, each over what was said, when they can be shown. */
              withQuestions={!request.answers}
            />
            <Said request={request} nameOf={nameOf} />
          </div>
        ))}
      </div>
    </PanelSection>
  );
};
