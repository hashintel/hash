// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TriggersPanelBody } from "./triggers-panel";

import type { FlowSchedules, TriggerRow } from "../shared/flow-triggers";
import type { EntityId } from "@blockprotocol/type-system";

vi.mock(
  "../../../../../../../components/hooks/use-get-owner-for-entity",
  () => ({
    useGetOwnerForEntity: () => () => ({ shortname: "example-org" }),
  }),
);

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const supplierCheck: TriggerRow = {
  entityId: "web~a" as EntityId,
  text: "Supplier check",
  on: true,
  scheduleSpec: { type: "interval", intervalMs: 600_000 },
};

const renderPanel = (schedules: FlowSchedules) =>
  render(
    <TriggersPanelBody
      flowDefinitionEntityId={"web~flow" as EntityId}
      schedules={schedules}
      sheetOpen={false}
      onSheetOpenChange={() => {}}
    />,
  );
const search = (term: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Search triggers" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search triggers" }), {
    target: { value: term },
  });
};

it("filters manual runs as a trigger that's on", async () => {
  renderPanel([supplierCheck]);
  expect(screen.getByText("Manual runs")).toBeTruthy();

  fireEvent.click(screen.getByRole("radio", { name: "Off" }));
  expect(await screen.findByText("No triggers match")).toBeTruthy();
  expect(screen.queryByText("Manual runs")).toBeNull();
});

it("counts manual runs among a search's matches", () => {
  renderPanel([supplierCheck]);

  search("manual");
  expect(screen.getByText("Manual runs")).toBeTruthy();
  expect(screen.getByText("1 match")).toBeTruthy();
  expect(screen.queryByText("No triggers match")).toBeNull();
});

it("counts no matches before the schedules have loaded", () => {
  renderPanel("loading");

  search("supplier");
  expect(screen.getByText("Loading schedules…")).toBeTruthy();
  expect(screen.queryByText(/match/)).toBeNull();
});

it("says a flow has no schedules, under its manual runs", () => {
  renderPanel([]);
  expect(screen.getByText("Manual runs")).toBeTruthy();
  expect(screen.getByText("No schedules")).toBeTruthy();
});

it("says nothing matches under Off when a flow has no schedules", async () => {
  renderPanel([]);

  fireEvent.click(screen.getByRole("radio", { name: "Off" }));
  expect(await screen.findByText("No triggers match")).toBeTruthy();
  expect(screen.queryByText("No schedules")).toBeNull();
});
