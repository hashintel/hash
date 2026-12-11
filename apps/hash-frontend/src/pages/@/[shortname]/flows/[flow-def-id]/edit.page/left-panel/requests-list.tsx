import { useState } from "react";

import { Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";

import { findStep, getStepName } from "../shared/find-step";
import { RunGlyph } from "../shared/run-marks";
import { getStepDisplay } from "../shared/step-display";
import { StepIconTile } from "../shared/step-icon-tile";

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
  display: "flex",
  flexShrink: "0",
  alignItems: "center",
  height: "8",
  m: "0",
  mb: "2",
  px: "2",
  textStyle: "xs",
  /* The prototype's 16px line box has no matching line-height token. */
  lineHeight: "[16px]",
  fontWeight: "normal",
  color: "fg.muted",
});
const row = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  flexShrink: "0",
  width: "full",
  minWidth: "0",
  px: "2",
  borderRadius: "md",
  textAlign: "left",
  cursor: "pointer",
  _hover: { bg: "bg.subtle" },
  _focusVisible: { bg: "bg.subtle" },
  "&[aria-current=true]": { bg: "bg.subtle" },
});
const stepRow = css({ height: "12" });
const lines = css({ flex: "1", minWidth: "0" });
const nameLine = css({
  display: "flex",
  textStyle: "sm",
  /* The prototype's 18px line box has no matching line-height token. */
  lineHeight: "[18px]",
  color: "fg.heading",
});
const name = css({ minWidth: "0", truncate: true });
const kindLine = css({
  display: "block",
  textStyle: "xs",
  /* Match the heading's compact line box. */
  lineHeight: "[16px]",
  color: "fg.muted",
  truncate: true,
});
/* Beside the name rather than in it, so a long name is cut short before its count. */
const count = css({ flexShrink: "0", whiteSpace: "pre", color: "fg.muted" });
const mark = css({ display: "flex", flexShrink: "0" });
const answeredToggle = css({
  height: "9",
  textStyle: "sm",
  color: "fg.muted",
});
/* As wide as a row's tile, so the chevron sits in the tiles' column. */
const chevronSlot = css({
  display: "flex",
  flexShrink: "0",
  justifyContent: "center",
  width: "8",
});

/** The steps that asked, in the order they first did, each with how many of the requests are its own. */
const groupByStep = (requests: RunRequest[]) => {
  const counts = new Map<string, number>();

  for (const { request } of requests) {
    const { stepId } = parseStepRunId(request.stepId);

    counts.set(stepId, (counts.get(stepId) ?? 0) + 1);
  }

  return [...counts].map(([stepId, requestCount]) => ({
    stepId,
    requestCount,
  }));
};

/** A step that asked: its tile, its name over its action's, and whether its requests are open or answered. */
const StepRow = ({
  stepId,
  requestCount,
  flowDefinition,
  answered,
  selected,
  onClick,
}: {
  stepId: string;
  /** How many of the requests listed with it are this step's: one per item, for a step that runs per item. */
  requestCount: number;
  flowDefinition: FlowDefinition<string>;
  answered: boolean;
  selected: boolean;
  onClick: () => void;
}) => {
  const step = findStep(flowDefinition.steps, stepId)?.step;
  const display = step && getStepDisplay(step);
  const stepName = step ? getStepName(step) : stepId;

  return (
    <button
      type="button"
      className={cx(row, stepRow)}
      aria-current={selected || undefined}
      onClick={onClick}
    >
      <StepIconTile
        icon={display?.icon ?? "lightning"}
        tone={display?.tone ?? "neutral"}
        size="list"
      />
      <span className={lines}>
        <span className={nameLine}>
          <span className={name}>{stepName}</span>
          {requestCount > 1 && <span className={count}> · {requestCount}</span>}
        </span>
        {display && display.title !== stepName && (
          <span className={kindLine}>{display.title}</span>
        )}
      </span>
      <span className={mark}>
        <RunGlyph state={answered ? "done" : "needsReview"} />
      </span>
    </button>
  );
};

/**
 * The run's requests to people, above its steps: the steps with open ones under their count, then "Answered", which
 * opens the steps whose requests were answered. Selecting a step selects it in the run, where its panel shows its
 * requests.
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
  const [showAnswered, setShowAnswered] = useState(false);

  const open = requests.filter((runRequest) => runRequest.open);
  const answered = requests.filter(({ answer }) => answer);

  if (open.length === 0 && answered.length === 0) {
    return null;
  }

  const openSteps = groupByStep(open);
  const [selectedStepId] = selectedStepIds.length === 1 ? selectedStepIds : [];
  /* A step with requests both open and answered is marked where it still waits. */
  const waiting = new Set(openSteps.map(({ stepId }) => stepId));

  return (
    <section className={section} aria-label="Requests">
      {open.length > 0 && (
        <h2 className={heading}>Needs review · {open.length}</h2>
      )}
      {openSteps.map(({ stepId, requestCount }) => (
        <StepRow
          key={stepId}
          stepId={stepId}
          requestCount={requestCount}
          flowDefinition={flowDefinition}
          answered={false}
          selected={selectedStepId === stepId}
          onClick={() => onRequestClick(stepId)}
        />
      ))}
      {answered.length > 0 && (
        <button
          type="button"
          className={cx(row, answeredToggle)}
          aria-expanded={showAnswered}
          onClick={() => setShowAnswered(!showAnswered)}
        >
          <span className={chevronSlot}>
            <Icon
              name={showAnswered ? "chevronDown" : "chevronRight"}
              size="xs"
            />
          </span>
          Answered · {answered.length}
        </button>
      )}
      {showAnswered &&
        groupByStep(answered).map(({ stepId, requestCount }) => (
          <StepRow
            key={stepId}
            stepId={stepId}
            requestCount={requestCount}
            flowDefinition={flowDefinition}
            answered
            selected={selectedStepId === stepId && !waiting.has(stepId)}
            onClick={() => onRequestClick(stepId)}
          />
        ))}
    </section>
  );
};
