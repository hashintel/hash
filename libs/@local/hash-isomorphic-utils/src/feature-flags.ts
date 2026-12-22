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
   * Whether the user can connect Clay, under Settings > Integrations and with an API key of their own, for flow
   * steps to look records up with
   */
  "clayIntegration",
  /**
   * Whether the user can connect Customer.io, under Settings > Integrations and with a private key of their own, for
   * flow steps to read and update people with
   */
  "customerIoIntegration",
] as const;

export type FeatureFlag = (typeof featureFlags)[number];

export const isFeatureFlag = (flag: string): flag is FeatureFlag =>
  featureFlags.some((knownFlag) => knownFlag === flag);
