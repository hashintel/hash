import type { FeatureFlag } from "@local/hash-isomorphic-utils/feature-flags";

export type FeatureFlaggedSection =
  | "processes"
  | "goals"
  | "environments"
  | "notes"
  | "dashboards"
  | "favorites"
  | "supplyChain"
  | "clayIntegration"
  | "customerIoIntegration";

type FeatureFlaggedSectionDefinition = {
  /** The user must have every one of these flags enabled. */
  requiredFlags: readonly FeatureFlag[];
  /**
   * The section's own pages, as Next.js pathnames (e.g. `/environments/[uuid]`).
   * A user without the section's flags is redirected away from them.
   */
  pathnames: readonly string[];
};

/**
 * The parts of the app that are only available to users with certain feature
 * flags. The sidebar reads it to decide which links to show, and `_app` reads
 * it to decide which pages to serve, so the two cannot disagree about which
 * flags a section needs.
 */
export const featureFlaggedSections: Record<
  FeatureFlaggedSection,
  FeatureFlaggedSectionDefinition
> = {
  processes: {
    requiredFlags: ["workers"],
    pathnames: [
      "/processes",
      "/flows",
      "/flows/triggers",
      "/workers",
      "/@/[shortname]/workers/[run-id]",
      "/@/[shortname]/flows/[flow-def-id]",
      "/@/[shortname]/flows/[flow-def-id]/edit",
    ],
  },
  goals: {
    requiredFlags: ["workers", "ai"],
    pathnames: ["/goals", "/goals/new"],
  },
  environments: {
    requiredFlags: ["workers"],
    pathnames: ["/environments", "/environments/[uuid]"],
  },
  notes: {
    requiredFlags: ["notes"],
    pathnames: ["/notes"],
  },
  dashboards: {
    requiredFlags: ["dashboards"],
    pathnames: ["/dashboard/[dashboard-id]"],
  },
  favorites: {
    requiredFlags: ["favorites"],
    pathnames: [],
  },
  supplyChain: {
    requiredFlags: ["supplyChain"],
    pathnames: [
      "/supply-chain",
      "/supply-chain/site/[site-id]",
      "/supply-chain/site/[site-id]/opportunity/[opportunity-type]/[product-id]/[step-id]",
      "/supply-chain/product/[product-id]",
    ],
  },
  clayIntegration: {
    requiredFlags: ["clayIntegration"],
    pathnames: ["/settings/integrations/clay"],
  },
  customerIoIntegration: {
    requiredFlags: ["customerIoIntegration"],
    pathnames: ["/settings/integrations/customer-io"],
  },
};

export const featureFlaggedSectionNames = Object.keys(
  featureFlaggedSections,
) as FeatureFlaggedSection[];

export const isSectionEnabled = (
  section: FeatureFlaggedSection,
  isFlagEnabled: (featureFlag: FeatureFlag) => boolean,
): boolean =>
  featureFlaggedSections[section].requiredFlags.every((featureFlag) =>
    isFlagEnabled(featureFlag),
  );
