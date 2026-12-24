// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { TriggerRows } from "./trigger-rows";

import type { TriggerRow } from "../../shared/flow-triggers";
import type { EntityId } from "@blockprotocol/type-system";

vi.mock(
  "../../../../../../../../components/hooks/use-get-owner-for-entity",
  () => ({ useGetOwnerForEntity: () => () => ({ shortname: "example-org" }) }),
);

afterEach(cleanup);

const trigger = (id: string, text: string): TriggerRow => ({
  entityId: `web~${id}` as EntityId,
  text,
  on: true,
  scheduleSpec: { type: "cron", cronExpression: "0 8 * * 1", timezone: "UTC" },
});

const renderRows = () =>
  render(
    <TriggerRows
      flowDefinitionEntityId={"web~flow" as EntityId}
      rows={[trigger("a", "Supplier check"), trigger("b", "Weekly digest")]}
    />,
  );
const toggle = (name: string) => screen.getByRole("button", { name });

it("shows a trigger's details under it, one trigger at a time", () => {
  renderRows();
  expect(screen.queryByText("Repeat")).toBeNull();

  fireEvent.click(toggle("Supplier check"));
  expect(toggle("Supplier check").getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Every Monday")).toBeTruthy();
  expect(screen.getByText("@example-org")).toBeTruthy();

  fireEvent.click(toggle("Weekly digest"));
  expect(toggle("Supplier check").getAttribute("aria-expanded")).toBe("false");
  expect(screen.getAllByText("Repeat")).toHaveLength(1);

  fireEvent.click(toggle("Weekly digest"));
  expect(screen.queryByText("Repeat")).toBeNull();
});

it("links only the expanded trigger to its form on the Triggers page", () => {
  renderRows();
  expect(screen.queryByRole("link")).toBeNull();

  fireEvent.click(toggle("Weekly digest"));
  expect(
    screen
      .getByRole("link", { name: "Edit Weekly digest" })
      .getAttribute("href"),
  ).toBe("/flows/triggers?flow=web~flow&edit=web~b");
});
