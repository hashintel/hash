import { wrapFlowActionActivities } from "@local/hash-backend-utils/flows/wrap-flow-action-activities";

import { createAviationActivities } from "./flow-activities/aviation-activities.js";
import { createCustomerIoActivities } from "./flow-activities/customer-io-activities.js";
import { createEnrichmentActivities } from "./flow-activities/enrichment-activities.js";
import { createIntegrationActivities } from "./flow-activities/integration-activities.js";

import type { CreateFlowActivities } from "@local/hash-backend-utils/flows";
import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { GraphApi } from "@local/hash-graph-client";
import type { IntegrationFlowActionDefinitionId } from "@local/hash-isomorphic-utils/flows/action-definitions";

export const createFlowActivities: CreateFlowActivities<
  IntegrationFlowActionDefinitionId
> = ({
  graphApiClient,
  vaultClient,
}: {
  graphApiClient: GraphApi;
  vaultClient: VaultClient | undefined;
}) =>
  wrapFlowActionActivities<IntegrationFlowActionDefinitionId>({
    ...createAviationActivities({ graphApiClient }),
    ...createCustomerIoActivities({ graphApiClient, vaultClient }),
    ...createEnrichmentActivities({ graphApiClient, vaultClient }),
    ...createIntegrationActivities({ graphApiClient }),
  });
