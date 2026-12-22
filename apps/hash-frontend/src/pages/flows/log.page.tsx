import { Box, Container, Stack, Typography } from "@mui/material";
import { useRouter } from "next/router";
import { useCallback, useMemo, useState } from "react";

import { TerminalLightIcon } from "@hashintel/design-system";
import { workerFlowFilterParam } from "@local/hash-isomorphic-utils/flows/frontend-paths";

import { getLayoutWithSidebar } from "../../shared/layout";
import { WorkersHeader } from "../../shared/workers-header";
import { FlowRunsContextProvider } from "../shared/flow-runs-context-provider";
import { FlowRunTable } from "./log.page/flow-run-table";
import { FlowSchedulesTable } from "./log.page/flow-schedules-table";

import type { NextPageWithLayout } from "../../shared/layout";

const defaultRowsPerPage = 20;

const ActivityLogPageContent = () => {
  const {
    query: { [workerFlowFilterParam]: definitionFilterQueryParam },
  } = useRouter();

  const flowDefinitionEntityIdFilter = useMemo(() => {
    if (!definitionFilterQueryParam) {
      return undefined;
    }
    return Array.isArray(definitionFilterQueryParam)
      ? definitionFilterQueryParam
      : [definitionFilterQueryParam];
  }, [definitionFilterQueryParam]);

  return (
    <Box>
      <WorkersHeader
        crumbs={[
          {
            icon: null,
            id: "activity",
            title: "Activity Log",
          },
        ]}
        title={{ text: "Activity Log", Icon: TerminalLightIcon }}
        subtitle="A complete record of all worker activity in your webs"
      />
      <Container sx={{ my: 4, px: 4 }}>
        <Stack spacing={4}>
          <Box>
            <Typography variant="h5" sx={{ mb: 2, fontWeight: 600 }}>
              Flow Runs
            </Typography>
            <FlowRunTable
              flowDefinitionEntityIdFilter={flowDefinitionEntityIdFilter}
            />
          </Box>

          <Box>
            <Typography variant="h5" sx={{ mb: 2, fontWeight: 600 }}>
              Schedules
            </Typography>
            <FlowSchedulesTable />
          </Box>
        </Stack>
      </Container>
    </Box>
  );
};

const ActivityLogPage: NextPageWithLayout = () => {
  const [currentCursor, setCurrentCursor] = useState<string | null>(null);
  const [previousCursors, setPreviousCursors] = useState<string[]>([]);

  const handleNextPage = useCallback(
    (nextCursor: string) => {
      setPreviousCursors((prev) => [...prev, currentCursor ?? ""]);
      setCurrentCursor(nextCursor);
    },
    [currentCursor],
  );

  const handlePreviousPage = useCallback(() => {
    setPreviousCursors((prev) => {
      const newStack = [...prev];
      const prevCursor = newStack.pop();
      setCurrentCursor(prevCursor === "" ? null : (prevCursor ?? null));
      return newStack;
    });
  }, []);

  const pagination = useMemo(
    () => ({
      currentCursor,
      previousCursors,
      rowsPerPage: defaultRowsPerPage,
      onNextPage: handleNextPage,
      onPreviousPage: handlePreviousPage,
    }),
    [currentCursor, previousCursors, handleNextPage, handlePreviousPage],
  );

  return (
    <FlowRunsContextProvider
      pagination={pagination}
      selectedFlowRunEntityId={null}
    >
      <ActivityLogPageContent />
    </FlowRunsContextProvider>
  );
};

ActivityLogPage.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default ActivityLogPage;
