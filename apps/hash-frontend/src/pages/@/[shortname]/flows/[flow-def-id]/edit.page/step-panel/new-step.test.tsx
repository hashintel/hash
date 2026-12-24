// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { StepPanel } from "../step-panel";

import type { EntityId } from "@blockprotocol/type-system";

vi.mock("../../../../../../../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({ latestEntityTypes: [] }),
}));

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

const renderSendEmail = ({ isNewStep }: { isNewStep: boolean }) =>
  render(
    <StepPanel
      editor={createFlowEditor(
        flowWith([actionStep("email", { actionDefinitionId: "sendEmail" })]),
      )}
      flowDefinitionEntityId={
        "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b~0199a1b2-c3d4-7e5f-8a9b-111111111111" as EntityId
      }
      subject={{ stepId: "email" }}
      isNewStep={isNewStep}
      schedules={[]}
      onSelectStart={() => {}}
      onSelectStep={() => {}}
    />,
  );

const focusText = (name: string | RegExp) =>
  act(() => screen.getByRole("textbox", { name }).focus());

const focusField = (name: string) =>
  act(() =>
    screen.getByRole("button", { name: `${name}: no value, required` }).focus(),
  );

it("says what a step is missing when it's opened", () => {
  renderSendEmail({ isNewStep: false });

  expect(screen.getAllByText("Required")).toHaveLength(3);
});

it("says what a new step's field is missing once the field is left", () => {
  renderSendEmail({ isNewStep: true });
  expect(screen.queryAllByText("Required")).toHaveLength(0);

  focusField("To");
  expect(screen.queryAllByText("Required")).toHaveLength(0);

  focusText(/^Subject/);
  expect(screen.getAllByText("Required")).toHaveLength(1);

  focusText("Description");
  expect(screen.getAllByText("Required")).toHaveLength(2);
});

it("counts a field as left when the next one's menu takes focus", async () => {
  renderSendEmail({ isNewStep: true });
  focusField("To");

  const replyTo = screen.getByRole("button", { name: "Reply to: no value" });
  fireEvent.pointerDown(replyTo, { button: 0, pointerType: "mouse" });
  fireEvent.click(replyTo);
  const menu = await screen.findByRole("menu");
  expect(menu.closest("aside")).toBeNull();
  act(() => menu.focus());

  expect(screen.getAllByText("Required")).toHaveLength(1);
});

it("counts a field as left once beside the fields is clicked", () => {
  renderSendEmail({ isNewStep: true });
  focusField("To");

  fireEvent.click(screen.getByRole("heading", { name: "Inputs" }));
  expect(screen.getAllByText("Required")).toHaveLength(1);
});
