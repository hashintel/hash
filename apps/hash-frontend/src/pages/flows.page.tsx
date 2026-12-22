import { useMemo, useState } from "react";

import { LoadingSpinner } from "@hashintel/ds-components";
import { isGoalFlowDefinitionEntityId } from "@local/hash-isomorphic-utils/flows/flow-definition-ids";
import {
  generateFlowDefinitionPath,
  generateFlowEditorPath,
} from "@local/hash-isomorphic-utils/flows/frontend-paths";

import { useGetOwnerForEntity } from "../components/hooks/use-get-owner-for-entity";
import { getLayoutWithSidebar } from "../shared/layout";
import { useActors } from "../shared/use-actors";
import { FlowsEmptyState } from "./flows.page/flows-empty-state";
import { FlowsTable } from "./flows.page/flows-table";
import { NewFlowButton } from "./flows.page/new-flow-button";
import { useCreateFlow } from "./flows.page/use-create-flow";
import { DsComponentsScope } from "./shared/ds-components-scope";
import { useFlowDefinitionsContext } from "./shared/flow-definitions-context";
import { FlowDefinitionsContextProvider } from "./shared/flow-definitions-context-provider";
import { ListPageHeader } from "./shared/list-page-header";
import { content, loading } from "./shared/list-table";

import type { NextPageWithLayout } from "../shared/layout";
import type { FlowRow } from "./flows.page/flows-table";

const FlowsPageContent = () => {
  const [searchText, setSearchText] = useState("");

  const { flowDefinitions, loading: flowsLoading } =
    useFlowDefinitionsContext();

  const getOwner = useGetOwnerForEntity();

  const createFlow = useCreateFlow();

  const editorAccountIds = useMemo(
    () => flowDefinitions.map(({ lastEditedById }) => lastEditedById),
    [flowDefinitions],
  );

  const { actors } = useActors({ accountIds: editorAccountIds });

  const flows = useMemo<FlowRow[]>(() => {
    const editorNames = new Map(
      actors?.map(({ accountId, displayName }) => [accountId, displayName]),
    );

    return flowDefinitions
      .filter(
        ({ flowDefinitionEntityId }) =>
          !isGoalFlowDefinitionEntityId(flowDefinitionEntityId),
      )
      .map(
        ({
          flowDefinitionEntityId,
          name,
          userCanUpdate,
          lastEditedAt,
          lastEditedById,
        }) => {
          const { shortname } = getOwner({
            entityId: flowDefinitionEntityId,
          });
          const pathParams = { shortname, flowDefinitionEntityId };

          return {
            flowDefinitionEntityId,
            name,
            /* The editor can't open a flow the user can't edit, so that opens on its own page. */
            path: userCanUpdate
              ? generateFlowEditorPath(pathParams)
              : generateFlowDefinitionPath(pathParams),
            editable: userCanUpdate,
            lastEditedAt,
            lastEditedBy: editorNames.get(lastEditedById) ?? null,
          };
        },
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [flowDefinitions, getOwner, actors]);

  const search = searchText.trim();

  const matchingFlows = useMemo(
    () =>
      flows.filter(({ name }) =>
        name.toLowerCase().includes(search.toLowerCase()),
      ),
    [flows, search],
  );

  return (
    <DsComponentsScope>
      <main className={content}>
        <ListPageHeader
          name="Flows"
          description="Processes that workers can monitor and manage"
          hasItems={flows.length > 0}
          searchText={searchText}
          setSearchText={setSearchText}
          createButton={<NewFlowButton {...createFlow} />}
        />
        {flows.length === 0 ? (
          flowsLoading ? (
            <div className={loading}>
              <LoadingSpinner size="lg" />
            </div>
          ) : (
            <FlowsEmptyState
              title="No flows yet"
              description="A flow runs the same steps each time: by hand, on a schedule, or when data changes."
            >
              <NewFlowButton {...createFlow} />
            </FlowsEmptyState>
          )
        ) : matchingFlows.length === 0 ? (
          <FlowsEmptyState
            title="No flow matches"
            description={`Nothing is called “${search}”.`}
          />
        ) : (
          <FlowsTable flows={matchingFlows} />
        )}
      </main>
    </DsComponentsScope>
  );
};

const FlowsPage: NextPageWithLayout = () => {
  return (
    <FlowDefinitionsContextProvider selectedFlowDefinitionEntityId={null}>
      <FlowsPageContent />
    </FlowDefinitionsContextProvider>
  );
};

FlowsPage.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default FlowsPage;
