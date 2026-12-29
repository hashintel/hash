import { expect, test } from "vitest";

import { allowDestructiveEdits } from "./browser-turn.ts";

import type { Page } from "@playwright/test";

test("a panel the launcher doesn't know is neither clicked nor recorded", async () => {
  const actions: string[] = [];
  const panel = {
    first: () => panel,
    waitFor: async () => {},
    getAttribute: async () => "Approve something new",
    getByRole: () => {
      actions.push("read or clicked");
      return panel;
    },
  };
  const page = { getByRole: () => panel } as unknown as Page;

  await expect(
    allowDestructiveEdits(
      page,
      () => false,
      async ({ kind }) => {
        actions.push(kind);
      },
    ),
  ).rejects.toThrow('"Approve something new" is not one the launcher allows');
  expect(actions).toEqual([]);
});
