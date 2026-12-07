export const featureFlags = [
  /**
   * Whether pages should be accessible from the sidebar (either canvases or pages)
   */
  "pages",
  /**
   * Whether canvas can be created/edited via the UI
   */
  "canvases",
  /**
   * Whether documents can be created/edited via the UI
   */
  "documents",
  /**
   * Whether notes can be viewed on the notes page, and created/edited via the UI
   */
  "notes",
  /**
   * Whether the Favorites sidebar section and the "Add to favorites" menu item are shown
   */
  "favorites",
  /**
   * Whether workers are enabled (if 'ai' is disabled, 'goals' and AI-related flow steps will not be present)
   */
  "workers",
  /**
   * Whether AI-related features are enabled, e.g. embedding creation, AI-utilising flow steps
   */
  "ai",
  /**
   * Whether the supply chain dashboard views are accessible
   */
  "supplyChain",
  /**
   * Whether the AI-generated dashboards views are accessible
   */
  "dashboards",
  /**
   * Whether the user can connect, under Settings > Integrations and with credentials of their own, the integrations
   * that exist for flow steps to use, such as Clay
   */
  "flowIntegrations",
] as const;

export type FeatureFlag = (typeof featureFlags)[number];
