// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { useGetOwnerForEntity } from "./use-get-owner-for-entity";

import type { WebId } from "@blockprotocol/type-system";

vi.mock("./use-orgs", () => ({
  useOrgs: () => ({ loading: false, orgs: [] }),
}));
vi.mock("./use-users", () => ({
  useUsers: () => ({
    loading: false,
    users: [{ accountId: "personal", shortname: "alice" }],
  }),
}));

it("resolves a personal flow owner when no organizations are visible", () => {
  const { result } = renderHook(() => useGetOwnerForEntity());
  expect(result.current({ webId: "personal" as WebId })).toMatchObject({
    shortname: "alice",
    isOrg: false,
  });
});
