import { createAskAPersonAction } from "./integration-activities/ask-a-person-action.js";
import { createPersistIntegrationEntitiesAction } from "./integration-activities/persist-integration-entities-action.js";

import type { GraphApi } from "@local/hash-graph-client";

export const createIntegrationActivities = ({
  graphApiClient,
}: {
  graphApiClient: GraphApi;
}) => ({
  askAPersonAction: createAskAPersonAction({ graphApiClient }),
  persistIntegrationEntitiesAction: createPersistIntegrationEntitiesAction({
    graphApiClient,
  }),
});
