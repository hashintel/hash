import { Banner, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useAuthenticatedUser } from "../../../../../shared/auth-info-context";
import { toRunRow } from "./logs-view/run-list";
import { RunsTable } from "./logs-view/runs-table";

import type { FlowRunner } from "./shared/run-flow";
import type { FlowRuns } from "./shared/use-flow-runs";
import type { EntityId, WebId } from "@blockprotocol/type-system";
import type { ReactNode } from "react";

/* Outside the page, so they stay in view as the runs scroll. */
const noticeArea = css({ px: "6", pt: "6" });
const noticeList = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  maxWidth: "[560px]",
  mx: "auto",
});
const page = css({ flex: "1", minHeight: "0", overflowY: "auto", p: "6" });
const heading = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  mb: "3",
});
const title = css({
  textStyle: "lg",
  fontWeight: "semibold",
  color: "fg.heading",
});
const runCount = css({ textStyle: "xs", color: "fg.subtle" });
const centered = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "1",
  height: "full",
  textAlign: "center",
});
const emptyTitle = css({
  textStyle: "base",
  fontWeight: "medium",
  color: "fg.heading",
});
const emptyText = css({ textStyle: "sm", color: "fg.muted" });
const failure = css({ maxWidth: "[560px]", mx: "auto" });

const LogsPage = ({
  notices,
  children,
}: {
  notices: ReactNode;
  children: ReactNode;
}) => (
  <>
    {notices ? (
      <div className={noticeArea}>
        <div className={noticeList}>{notices}</div>
      </div>
    ) : null}
    <div className={page}>{children}</div>
  </>
);

/** The editor's Logs view: the flow's runs. */
export const LogsView = ({
  flowRuns,
  notices,
  onRetry,
  getRunPath,
  runner,
}: {
  flowRuns: FlowRuns;
  /** Banners shown above the runs, e.g. that an autosave was refused. */
  notices: ReactNode;
  /** Reads the runs again after they couldn't be loaded. */
  onRetry: () => void;
  /** Where a run opens. */
  getRunPath: (flowRunEntityId: EntityId) => string;
  /** What a run's Re-run runs the flow with. */
  runner: FlowRunner;
}) => {
  const { authenticatedUser } = useAuthenticatedUser();

  if (flowRuns.status === "loading") {
    return (
      <LogsPage notices={notices}>
        <div className={centered}>
          <LoadingSpinner size="lg" />
        </div>
      </LogsPage>
    );
  }

  if (flowRuns.status === "failed") {
    return (
      <LogsPage notices={notices}>
        <div className={failure}>
          <Banner tone="error">
            <Banner.Title>Couldn't load this flow's runs</Banner.Title>
            <Banner.Description>{flowRuns.message}</Banner.Description>
            <Banner.Actions>
              <Banner.ActionButton onClick={onRetry}>
                Try again
              </Banner.ActionButton>
            </Banner.Actions>
          </Banner>
        </div>
      </LogsPage>
    );
  }

  if (flowRuns.runs.length === 0) {
    return (
      <LogsPage notices={notices}>
        <div className={centered}>
          <span className={emptyTitle}>No runs yet</span>
          <span className={emptyText}>
            Runs of this flow show here, whether started with Run or by a
            schedule.
          </span>
        </div>
      </LogsPage>
    );
  }

  /* The runs the user can read are in their own web or their orgs'. */
  const webShortnames = new Map<WebId, string | undefined>([
    [authenticatedUser.accountId, authenticatedUser.shortname],
    ...authenticatedUser.memberOf.map(
      ({ org }) => [org.webId, org.shortname] as const,
    ),
  ]);

  return (
    <LogsPage notices={notices}>
      <div className={heading}>
        <span className={title}>Runs</span>
        <span className={runCount}>
          {flowRuns.runs.length === 1
            ? "1 run"
            : `${flowRuns.runs.length} runs`}
        </span>
      </div>
      <RunsTable
        rows={flowRuns.runs.map((run) =>
          toRunRow(run, webShortnames.get(run.webId) ?? null),
        )}
        now={flowRuns.loadedAt}
        getRunPath={getRunPath}
        runner={runner}
      />
    </LogsPage>
  );
};
