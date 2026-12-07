import { enrichCompanyAction } from "./enrichment-activities/enrich-company-action.js";

/**
 * Creates the flow action activities that look records up with a paid enrichment provider.
 */
export const createEnrichmentActivities = () => ({
  /**
   * Looks a company up by its domain or LinkedIn URL.
   */
  enrichCompanyAction,
});
