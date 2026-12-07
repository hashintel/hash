import { createEnrichCompanyAction } from "./enrichment-activities/enrich-company-action.js";

import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { GraphApi } from "@local/hash-graph-client";

/**
 * Creates the flow action activities that look records up with a paid enrichment provider, which the user a flow runs
 * as connects to under Settings > Integrations.
 */
export const createEnrichmentActivities = ({
  graphApiClient,
  vaultClient,
}: {
  graphApiClient: GraphApi;
  /** Absent on a worker without Vault, which can't read any user's connection to the provider. */
  vaultClient: VaultClient | undefined;
}) => ({
  /**
   * Looks a company up by its domain or LinkedIn URL.
   */
  enrichCompanyAction: createEnrichCompanyAction({
    graphApiClient,
    vaultClient,
  }),
});
