import { expect, test } from "vitest";

import { isFeatureFlag } from "./feature-flags.js";

test("ignores the retired notes flag on existing accounts", () => {
  expect(["notes"].filter(isFeatureFlag)).toEqual([]);
  expect(["ai", "notes", "favorites"].filter(isFeatureFlag)).toEqual([
    "ai",
    "favorites",
  ]);
});
