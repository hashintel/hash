import { expect, test } from "vitest";

import { isFeatureFlaggedPageHidden } from "./is-feature-flagged-page-hidden";

test.each([
  "/processes",
  "/environments",
  "/environments/[uuid]",
  "/flows",
  "/flows/triggers",
  "/workers",
  "/@/[shortname]/workers/[run-id]",
  "/@/[shortname]/flows/[flow-def-id]",
  "/@/[shortname]/flows/[flow-def-id]/edit",
])("%s requires the workers flag", (pathname) => {
  expect(
    isFeatureFlaggedPageHidden({ pathname, enabledFeatureFlags: [] }),
  ).toBe(true);
  expect(
    isFeatureFlaggedPageHidden({ pathname, enabledFeatureFlags: ["ai"] }),
  ).toBe(true);
  expect(
    isFeatureFlaggedPageHidden({
      pathname,
      enabledFeatureFlags: ["workers"],
    }),
  ).toBe(false);
});

test.each(["/goals", "/goals/new"])(
  "%s requires both workers and AI",
  (pathname) => {
    expect(
      isFeatureFlaggedPageHidden({
        pathname,
        enabledFeatureFlags: ["workers"],
      }),
    ).toBe(true);
    expect(
      isFeatureFlaggedPageHidden({ pathname, enabledFeatureFlags: ["ai"] }),
    ).toBe(true);
    expect(
      isFeatureFlaggedPageHidden({
        pathname,
        enabledFeatureFlags: ["workers", "ai"],
      }),
    ).toBe(false);
  },
);

test.each([
  "/supply-chain",
  "/supply-chain/site/[site-id]",
  "/supply-chain/site/[site-id]/opportunity/[opportunity-type]/[product-id]/[step-id]",
  "/supply-chain/product/[product-id]",
])("%s requires the supplyChain flag", (pathname) => {
  expect(
    isFeatureFlaggedPageHidden({ pathname, enabledFeatureFlags: [] }),
  ).toBe(true);
  expect(
    isFeatureFlaggedPageHidden({
      pathname,
      enabledFeatureFlags: ["supplyChain"],
    }),
  ).toBe(false);
});

test.each(["/", "/entities", "/types", "/actions"])(
  "%s does not require a flag",
  (pathname) => {
    expect(
      isFeatureFlaggedPageHidden({ pathname, enabledFeatureFlags: [] }),
    ).toBe(false);
  },
);
