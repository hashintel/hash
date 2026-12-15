import { useEffect, useState } from "react";

import { Banner, Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";

import { useGetOwnerForEntity } from "../../components/hooks/use-get-owner-for-entity";
import { Link } from "../../shared/ui/link";
import { generateRunViewPath } from "../@/[shortname]/flows/[flow-def-id]/edit.page/run-path";
import { AnswerForm } from "../@/[shortname]/flows/[flow-def-id]/edit.page/shared/answer-form";
import {
  getShortRunId,
  shortRunIdFont,
} from "../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-id";
import { DsComponentsScope } from "../shared/ds-components-scope";
import {
  getApprovalPreview,
  getExpiry,
  getNextExpiryDelay,
} from "./approvals/approval-text";
import { useMyOpenInputRequests } from "./approvals/use-my-open-input-requests";

import type { PersonRequestType } from "../@/[shortname]/flows/[flow-def-id]/edit.page/shared/run-state";
import type { Approval } from "./approvals/use-my-open-input-requests";
import type {
  ExternalInputRequest,
  ExternalInputResponseWithoutUser,
} from "@local/hash-isomorphic-utils/flows/types";

const section = css({ display: "flex", flexDirection: "column", gap: "3" });
const heading = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  m: "0",
});
const headingTitle = css({
  textStyle: "xs",
  fontWeight: "semibold",
  textTransform: "uppercase",
  color: "fg.heading",
});
const headingCount = css({
  textStyle: "xs",
  fontWeight: "semibold",
  color: "fg.subtle",
});
const list = css({
  /* White, as the drafts' list below it and the Processes table are. */
  bg: "bgSolid.min",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "lg",
  overflow: "hidden",
});
const row = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  px: "6",
  py: "5",
  "& + &": {
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "bd.subtle",
  },
});
const reviewing = css({
  boxShadow: "[inset 3px 0 0 var(--colors-blue-bd-strong)]",
});
const meta = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  textStyle: "sm",
  color: "fg.muted",
});
const runName = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1",
  color: "fg.muted",
});
/* The arrow is blue, as it is beside a draft's name. The root `fg.link` is neutral. */
const runLink = css({
  _hover: { color: "blue.fg.link" },
  "& svg": { color: "blue.fg.link" },
});
const soon = css({ color: "status.warning.fg.body", fontWeight: "medium" });
const questionLine = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "4",
  "& > button": { flexShrink: "0" },
});
const question = css({
  m: "0",
  textStyle: "lg",
  fontWeight: "semibold",
  color: "fg.heading",
});
const preview = css({
  textStyle: "sm",
  color: "fg.muted",
  whiteSpace: "pre-line",
  lineClamp: "2",
  maxWidth: "[680px]",
});
const fullContext = css({
  textStyle: "sm",
  color: "fg.body",
  whiteSpace: "pre-wrap",
  bg: "bgSolid.surface",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "md",
  px: "3.5",
  py: "3",
  maxWidth: "[680px]",
});
const facts = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "3",
  textStyle: "sm",
  color: "fg.muted",
});
const form = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  maxWidth: "[680px]",
  pt: "3",
  borderTopWidth: "1px",
  borderTopStyle: "dashed",
  borderTopColor: "bd.subtle",
});
const done = css({ textStyle: "sm", color: "fg.muted" });
const doneChoice = css({ color: "fg.heading", fontWeight: "semibold" });
const paging = css({
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  gap: "2",
  textStyle: "sm",
  color: "status.error.fg.body",
});

const expiryTickMs = 30_000;

/** What the viewer answered, once it's sent: the choice's label, or that they answered. */
const getAnswerLabel = (
  request: ExternalInputRequest<PersonRequestType>,
  response: ExternalInputResponseWithoutUser,
) => {
  if (request.type === "decision" && response.type === "decision") {
    return (
      request.data.choices.find(({ value }) => value === response.data.choice)
        ?.label ?? response.data.choice
    );
  }

  return "Answered";
};

/**
 * A link to the step in its run, as plain text until the flow's web is known. The run shows the step's question and
 * the entities a decision asks the viewer to look at.
 */
const RunLink = ({
  runHref,
  label,
  children,
}: {
  runHref: string | undefined;
  /** An accessible name that starts with the visible text, for a link whose text alone doesn't say where it goes. */
  label?: string;
  children: string;
}) =>
  runHref ? (
    <Link href={runHref} noLinkStyle aria-label={label}>
      <span className={cx(runName, runLink)}>
        {children}
        <Icon name="arrowUpRight" size="xs" />
      </span>
    </Link>
  ) : (
    <span className={runName}>{children}</span>
  );

/**
 * One request: the run, which opens the step in it, the expiry, the question and a preview of its context. Review
 * opens the whole context and the run view's form in place, until the request is answered or expires.
 */
const ApprovalRow = ({
  approval: { request, flowRunEntityId, flowRunName, executionId },
  runHref,
  now,
  onReviewing,
  onAnswered,
}: {
  approval: Approval;
  /** Not known until the flow's web is. */
  runHref: string | undefined;
  now: Date;
  onReviewing: (isOpen: boolean) => void;
  onAnswered: () => void;
}) => {
  const [isReviewing, setIsReviewing] = useState(false);
  const [sent, setSent] = useState<ExternalInputResponseWithoutUser>();

  const expiry = getExpiry(request.expiresAt, now);
  const { itemIndex } = parseStepRunId(request.stepId);
  const [title = "", ...moreQuestions] =
    request.type === "decision"
      ? [request.data.question]
      : request.data.questions;
  const context = request.type === "decision" ? request.data.context : null;
  const entityCount =
    request.type === "decision" ? (request.data.entityIds?.length ?? 0) : 0;

  const open = !sent && expiry?.state !== "expired";
  const formOpen = open && isReviewing;

  return (
    <div className={cx(row, formOpen && reviewing)}>
      <div className={meta}>
        <RunLink runHref={runHref}>{flowRunName}</RunLink>
        {expiry && !sent && (
          <span className={cx(expiry.state === "soon" && soon)}>
            {expiry.label}
          </span>
        )}
      </div>
      {/* A question's form labels its fields with the questions, as the run view's does. */}
      {!(formOpen && request.type === "human-input") && (
        <div className={questionLine}>
          <p className={question}>{title}</p>
          {open && !isReviewing && (
            <Button
              size="sm"
              variant="subtle"
              onClick={() => {
                setIsReviewing(true);
                onReviewing(true);
              }}
            >
              Review
            </Button>
          )}
        </div>
      )}
      {sent ? (
        <span role="status" className={done}>
          <span className={doneChoice}>{getAnswerLabel(request, sent)}</span>
          {sent.type === "decision" && sent.data.comment
            ? ` · “${sent.data.comment}”`
            : ""}{" "}
          · Answer sent
        </span>
      ) : formOpen ? (
        <>
          {context && <div className={fullContext}>{context}</div>}
          <div className={facts}>
            <span>
              Run{" "}
              <span className={shortRunIdFont}>
                {getShortRunId(flowRunEntityId)}
              </span>
            </span>
            {itemIndex !== undefined && <span>Item {itemIndex + 1}</span>}
            {entityCount > 0 && (
              <RunLink
                runHref={runHref}
                label={`${entityCount} ${entityCount === 1 ? "entity" : "entities"} to look at in ${flowRunName}`}
              >
                {`${entityCount} ${entityCount === 1 ? "entity" : "entities"}`}
              </RunLink>
            )}
          </div>
          <div className={form}>
            <AnswerForm
              request={request}
              flowRunEntityId={flowRunEntityId}
              expectedExecutionId={executionId}
              onCancel={() => {
                setIsReviewing(false);
                onReviewing(false);
              }}
              onSent={(response) => {
                setSent(response);
                onAnswered();
              }}
            />
          </div>
        </>
      ) : (
        <>
          {context && (
            <div className={preview}>{getApprovalPreview(context)}</div>
          )}
          {moreQuestions.length > 0 && (
            <div className={preview}>
              +{moreQuestions.length} more{" "}
              {moreQuestions.length === 1 ? "question" : "questions"}
            </div>
          )}
        </>
      )}
    </div>
  );
};

/**
 * The requests waiting on the viewer, above the drafts on the Actions page: the soonest to expire first, each answered
 * in place. Hidden when nothing waits on them.
 */
export const Approvals = () => {
  const {
    approvals,
    totalCount,
    hasMore,
    loadMore,
    loadingMore,
    moreFailed,
    refreshError,
    retry,
    retrying,
    onReviewing,
    onAnswered,
  } = useMyOpenInputRequests();
  const getOwner = useGetOwnerForEntity();
  const [now, setNow] = useState(() => new Date());

  /* For a request's expiry to count down, and the request to close when it comes. */
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), expiryTickMs);

    return () => clearInterval(interval);
  }, []);

  /* And for a request to close the moment it expires, not at the next tick. Each tick looks again. */
  useEffect(() => {
    const delay = getNextExpiryDelay(
      approvals.map(({ request }) => request.expiresAt),
      new Date(),
    );

    if (delay === null || delay > expiryTickMs) {
      return;
    }

    const timeout = setTimeout(() => setNow(new Date()), delay);

    return () => clearTimeout(timeout);
  }, [approvals, now]);

  if (approvals.length === 0 && !refreshError) {
    return null;
  }

  return (
    <DsComponentsScope>
      <section className={section} aria-labelledby="approvals-heading">
        <h2 id="approvals-heading" className={heading}>
          <span className={headingTitle}>Approvals</span>
          <span className={headingCount}>{totalCount}</span>
        </h2>
        {refreshError && (
          <Banner
            tone={refreshError === "initial" ? "error" : "warning"}
            role="status"
          >
            <Banner.Title as="h3">
              {refreshError === "initial"
                ? "Couldn't load approvals"
                : "Approvals may be out of date"}
            </Banner.Title>
            <Banner.Actions>
              <Banner.ActionButton
                loading={retrying}
                onClick={() => {
                  void retry();
                }}
              >
                Try again
              </Banner.ActionButton>
            </Banner.Actions>
          </Banner>
        )}
        {approvals.length > 0 && (
          <div className={list}>
            {approvals.map((approval) => {
              /* Empty while the webs the viewer can see are loading. */
              const { shortname } = getOwner({
                entityId: approval.flowDefinitionEntityId,
              });

              return (
                <ApprovalRow
                  key={approval.requestKey}
                  approval={approval}
                  now={now}
                  runHref={
                    shortname
                      ? generateRunViewPath({
                          shortname,
                          flowDefinitionEntityId:
                            approval.flowDefinitionEntityId,
                          flowRunEntityId: approval.flowRunEntityId,
                          stepId: parseStepRunId(approval.request.stepId)
                            .stepId,
                        })
                      : undefined
                  }
                  onReviewing={(isOpen) => onReviewing(approval, isOpen)}
                  onAnswered={() => onAnswered(approval)}
                />
              );
            })}
          </div>
        )}
        {hasMore && (
          <div className={paging}>
            {moreFailed && (
              <span role="alert">Couldn't load more approvals.</span>
            )}
            <Button
              size="sm"
              variant="subtle"
              loading={loadingMore}
              onClick={() => {
                void loadMore();
              }}
            >
              {moreFailed ? "Try again" : "Show more"}
            </Button>
          </div>
        )}
      </section>
    </DsComponentsScope>
  );
};
