import { useMutation } from "@apollo/client";
import { useState } from "react";

import { Button, Form, RadioGroup, TextArea } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { submitExternalInputResponseMutation } from "@local/hash-isomorphic-utils/graphql/queries/flow.queries";

import type {
  SubmitExternalInputResponseMutation,
  SubmitExternalInputResponseMutationVariables,
} from "../../../../../../../graphql/api-types.gen";
import type { PersonRequestType } from "./run-state";
import type { EntityId } from "@blockprotocol/type-system";
import type {
  ExternalInputRequest,
  ExternalInputResponseWithoutUser,
} from "@local/hash-isomorphic-utils/flows/types";

const note = css({ textStyle: "sm", color: "fg.subtle" });
const failure = css({ textStyle: "sm", color: "status.error.fg.body" });
const actions = css({ display: "flex", justifyContent: "flex-end", gap: "2" });

type Sending =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; message: string };

/**
 * The form answering a request: a field per question, or for a decision, its choices and a comment. Submit sends the
 * answer at once. With `onCancel`, a Cancel button sits beside Submit. Once sent, `onSent` is told what was answered;
 * without it, the form says it was sent.
 */
export const AnswerForm = ({
  request,
  flowRunEntityId,
  expectedExecutionId,
  onCancel,
  onSent,
}: {
  request: ExternalInputRequest<PersonRequestType>;
  flowRunEntityId: EntityId;
  expectedExecutionId?: string;
  onCancel?: () => void;
  onSent?: (response: ExternalInputResponseWithoutUser) => void;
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

    /* A form left open can outlast its request, which takes no answer after it expires. */
    if (request.expiresAt && Date.parse(request.expiresAt) <= Date.now()) {
      setSending({ status: "failed", message: "the request has expired" });
      return;
    }

    setSending({ status: "sending" });

    try {
      await submit({
        variables: { flowRunEntityId, expectedExecutionId, response },
      });
      setSending({ status: "sent" });
      onSent?.(response);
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
          <Form.Field layout="block" label="Comment (optional)">
            <TextArea
              size="sm"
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
        {onCancel && (
          <Button
            size="sm"
            variant="subtle"
            disabled={sending.status === "sending"}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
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
      {sending.status === "sent" && !onSent && (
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
