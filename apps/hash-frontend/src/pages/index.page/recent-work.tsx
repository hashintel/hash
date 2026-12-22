import { Stack } from "@mui/material";

import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import { isGoalFlowDefinitionEntityId } from "@local/hash-isomorphic-utils/flows/flow-definition-ids";
import {
  generateFlowDefinitionPath,
  generateFlowEditorPath,
} from "@local/hash-isomorphic-utils/flows/frontend-paths";

import { useGetOwnerForEntity } from "../../components/hooks/use-get-owner-for-entity";
import { BoltLightIcon } from "../../shared/icons/bolt-light-icon";
import { ChartNetworkRegularIcon } from "../../shared/icons/chart-network-regular-icon";
import { PlusRegularIcon } from "../../shared/icons/plus-regular";
import { Button } from "../../shared/ui/button";
import { Link } from "../../shared/ui/link";
import { usePersistedNets } from "../environments.page/use-persisted-nets";
import { useFlowDefinitions } from "../shared/use-flow-definitions";
import {
  DashboardRow,
  DashboardSection,
  SectionStatus,
  ShortDate,
} from "./dashboard-section";

const previewSize = 4;

export const Processes = () => {
  const getOwner = useGetOwnerForEntity();
  const { flowDefinitions, loading, error } = useFlowDefinitions(
    previewSize + 1,
  );
  const flows = flowDefinitions
    .filter(
      ({ flowDefinitionEntityId }) =>
        !isGoalFlowDefinitionEntityId(flowDefinitionEntityId),
    )
    .slice(0, previewSize);
  return (
    <DashboardSection title="Processes" href="/flows">
      {flows.map(
        ({ flowDefinitionEntityId, name, userCanUpdate, lastEditedAt }) => {
          const { shortname } = getOwner({ entityId: flowDefinitionEntityId });
          const path = userCanUpdate
            ? generateFlowEditorPath
            : generateFlowDefinitionPath;
          return (
            <DashboardRow
              key={flowDefinitionEntityId}
              icon={<BoltLightIcon />}
              title={name || "Untitled flow"}
              aside={<ShortDate value={lastEditedAt} />}
              href={
                shortname
                  ? path({ shortname, flowDefinitionEntityId })
                  : "/flows"
              }
            />
          );
        },
      )}
      {!flows.length && (
        <SectionStatus loading={loading}>
          {error ? "Processes couldn’t load." : "No flows yet."}{" "}
          <Link href="/flows">{error ? "Open Flows" : "Create a flow"}</Link>
        </SectionStatus>
      )}
    </DashboardSection>
  );
};

export const Environments = () => {
  const { persistedNets, loading, error } = usePersistedNets(previewSize);
  return (
    <DashboardSection title="Environments" href="/environments">
      {persistedNets.map(({ entityId, title, lastUpdated }) => (
        <DashboardRow
          key={entityId}
          title={title || "Untitled environment"}
          icon={<ChartNetworkRegularIcon />}
          aside={<ShortDate value={lastUpdated} />}
          href={`/environments/${extractEntityUuidFromEntityId(entityId)}`}
        />
      ))}
      {!persistedNets.length &&
        (loading || error ? (
          <SectionStatus loading={loading}>
            Environments couldn’t load.{" "}
            <Link href="/environments">Open Environments</Link>
          </SectionStatus>
        ) : (
          <Stack alignItems="center" justifyContent="center" minHeight={144}>
            <Button
              href="/environments/draft"
              size="small"
              variant="secondary"
              startIcon={<PlusRegularIcon />}
            >
              Create environment
            </Button>
          </Stack>
        ))}
    </DashboardSection>
  );
};
