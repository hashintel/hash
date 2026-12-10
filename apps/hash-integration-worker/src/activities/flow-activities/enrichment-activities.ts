import { createEnrichCompanyAction } from "./enrichment-activities/enrich-company-action.js";
import { createEnrichPersonAction } from "./enrichment-activities/enrich-person-action.js";

import type { EnrichmentProviderServices } from "./enrichment-activities/shared/enrichment-provider.js";

/**
 * Creates the flow action activities that look records up with a paid enrichment provider, which the user a flow runs
 * as connects to under Settings > Integrations.
 */
export const createEnrichmentActivities = (
  services: EnrichmentProviderServices,
) => ({
  /**
   * Looks a company up by its domain or LinkedIn URL.
   */
  enrichCompanyAction: createEnrichCompanyAction(services),
  /**
   * Looks a person up by their email, their LinkedIn URL, or both.
   */
  enrichPersonAction: createEnrichPersonAction(services),
});
