import { css, cx } from "@hashintel/ds-helpers/css";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";

import { getAnswerText, getQuestionText } from "../run-view/run-requests";
import { findStep, getStepName } from "../shared/find-step";
import { RunGlyph } from "../shared/run-marks";

import type { RunRequest } from "../run-view/run-requests";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";

const section = css({
  display: "flex",
  flexDirection: "column",
  flexShrink: "0",
  /* Under half the panel, so a run with many requests still shows its steps. */
  maxHeight: "[45%]",
  overflowY: "auto",
  p: "2",
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: "bd.subtle",
});
const heading = css({
  m: "0",
  pl: "1",
  pb: "1",
  textStyle: "xs",
  color: "fg.subtle",
});
const answeredHeading = css({ pt: "3" });
const row = css({
  display: "flex",
  alignItems: "flex-start",
  gap: "2",
  width: "full",
  px: "1",
  py: "1.5",
  borderRadius: "md",
  textAlign: "left",
  cursor: "pointer",
  _hover: { bg: "bg.subtle" },
  _focusVisible: { bg: "bg.subtle" },
  "&[aria-current=true]": { bg: "bg.subtle" },
});
/* Centred on the question's first line. */
const mark = css({ display: "flex", flexShrink: "0", mt: "0.5" });
const lines = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.5",
  minWidth: "0",
});
const question = css({
  textStyle: "sm",
  color: "fg.heading",
  lineClamp: "2",
});
const subLine = css({ textStyle: "xs", color: "fg.subtle", truncate: true });

/** Where a request waits: its step, after its item for a step that runs once per item, as a long name is cut short. */
const getPlace = (
  { request }: RunRequest,
  flowDefinition: FlowDefinition<string>,
) => {
  const { stepId, itemIndex } = parseStepRunId(request.stepId);
  const found = findStep(flowDefinition.steps, stepId);
  const stepName = found ? getStepName(found.step) : stepId;

  return itemIndex === undefined
    ? stepName
    : `Item ${itemIndex + 1} · ${stepName}`;
};

const RequestRow = ({
  runRequest,
  flowDefinition,
  selected,
  onClick,
}: {
  runRequest: RunRequest;
  flowDefinition: FlowDefinition<string>;
  selected: boolean;
  onClick: () => void;
}) => {
  const answer = getAnswerText(runRequest);
  const place = getPlace(runRequest, flowDefinition);

  return (
    <button
      type="button"
      className={row}
      aria-current={selected || undefined}
      onClick={onClick}
    >
      <span className={mark}>
        <RunGlyph state={runRequest.open ? "needsReview" : "done"} />
      </span>
      <span className={lines}>
        <span className={question}>{getQuestionText(runRequest)}</span>
        <span className={subLine}>
          {answer === null ? place : `${answer} · ${place}`}
        </span>
      </span>
    </button>
  );
};

/**
 * The run's requests to people, above its steps: the open ones with their count, then the answered ones with what was
 * said. Selecting one selects the step that asked, whose panel answers it.
 */
export const RequestsList = ({
  requests,
  flowDefinition,
  selectedStepIds,
  onRequestClick,
}: {
  requests: RunRequest[];
  flowDefinition: FlowDefinition<string>;
  selectedStepIds: string[];
  /** Takes the id of the step that asked. */
  onRequestClick: (stepId: string) => void;
}) => {
  const open = requests.filter((runRequest) => runRequest.open);
  const answered = requests.filter(({ answer }) => answer);

  if (open.length === 0 && answered.length === 0) {
    return null;
  }

  const renderRow = (runRequest: RunRequest) => {
    const { stepId } = parseStepRunId(runRequest.request.stepId);

    return (
      <RequestRow
        key={runRequest.request.requestId}
        runRequest={runRequest}
        flowDefinition={flowDefinition}
        selected={selectedStepIds.length === 1 && selectedStepIds[0] === stepId}
        onClick={() => onRequestClick(stepId)}
      />
    );
  };

  return (
    <section className={section} aria-label="Requests">
      {open.length > 0 && (
        <>
          <h2 className={heading}>Needs review · {open.length}</h2>
          {open.map(renderRow)}
        </>
      )}
      {answered.length > 0 && (
        <>
          <h2 className={cx(heading, open.length > 0 && answeredHeading)}>
            Answered · {answered.length}
          </h2>
          {answered.map(renderRow)}
        </>
      )}
    </section>
  );
};
