// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { IconProvider } from "@hashintel/ds-components";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { StepPanel } from "../step-panel";

import type { EntityId } from "@blockprotocol/type-system";

vi.mock("../../../../../../../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({ latestEntityTypes: [] }),
}));

const originalScrollTo = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollTo",
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalScrollTo) {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  }
});

const renderStart = (flow = flowWith([])) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const editor = createFlowEditor(flow);
  const onSelectStep = vi.fn();
  render(
    <IconProvider
      icons={{
        text: (props) => <svg {...props} data-testid="text-icon" />,
        calendar: (props) => <svg {...props} data-testid="date-icon" />,
      }}
    >
      <StepPanel
        editor={editor}
        flowDefinitionEntityId={
          "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b~0199a1b2-c3d4-7e5f-8a9b-111111111111" as EntityId
        }
        subject={{ start: true }}
        isNewStep={false}
        schedules={[]}
        onSelectStart={() => {}}
        onSelectStep={onSelectStep}
      />
    </IconProvider>,
  );
  return { editor, onSelectStep };
};

const addInput = () => {
  fireEvent.click(screen.getByRole("button", { name: /Add input$/ }));
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Input name" });
};

it("names the Start panel and selects the new input name in an empty flow", () => {
  renderStart();
  const panel = within(
    screen.getByRole("complementary", { name: "Flow inputs" }),
  );
  expect(
    panel.getByRole("heading", { name: "Flow inputs", level: 2 }),
  ).toBeTruthy();
  expect(panel.getByText("Start")).toBeTruthy();
  expect(panel.getByText("No inputs yet")).toBeTruthy();
  const name = addInput();
  expect(panel.queryByText("No inputs yet")).toBeNull();
  expect(document.activeElement).toBe(name);
  expect([name.selectionStart, name.selectionEnd]).toEqual([
    0,
    name.value.length,
  ]);
  expect(panel.queryByText("Used in")).toBeNull();
});

it("commits a rename on Enter and discards the next edit on Escape", () => {
  const { editor } = renderStart();
  const name = addInput();
  fireEvent.change(name, { target: { value: "Region" } });
  fireEvent.keyDown(name, { key: "Enter" });
  expect(editor.getState().flowDefinition.inputs[0]?.label).toBe("Region");
  act(() => name.focus());
  fireEvent.change(name, { target: { value: "Discard" } });
  fireEvent.keyDown(name, { key: "Escape" });
  expect(name.value).toBe("Region");
  expect(editor.getState().flowDefinition.inputs[0]?.label).toBe("Region");
});

it("updates the type tile and saves the required flag without a duplicate label", async () => {
  const { editor } = renderStart();
  addInput();
  expect(screen.getAllByText("Required")).toHaveLength(1);
  expect(screen.getByTestId("text-icon").getAttribute("aria-hidden")).toBe(
    "true",
  );
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(editor.getState().flowDefinition.inputs[0]?.required).toBe(false),
  );
  HTMLElement.prototype.scrollTo = () => {};
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: "Date" }));
  expect(await screen.findByTestId("date-icon")).toBeTruthy();
  expect(editor.getState().flowDefinition.inputs[0]).toMatchObject({
    payloadKind: "Date",
    required: false,
  });
});

it("keeps the row menu focusable and removes the input from it", async () => {
  const { editor } = renderStart();
  addInput();
  const actions = screen.getByRole("button", { name: "Actions" });
  expect(actions.tabIndex).toBe(0);
  act(() => actions.focus());
  expect(document.activeElement).toBe(actions);
  fireEvent.click(actions);
  fireEvent.click(await screen.findByText("Remove input"));
  await waitFor(() =>
    expect(editor.getState().flowDefinition.inputs).toHaveLength(0),
  );
  expect(screen.getByText("No inputs yet")).toBeTruthy();
});

it("expands Used in and selects the step that consumes the input", () => {
  const { onSelectStep } = renderStart({
    ...flowWith([
      actionStep("fetch", {
        actionDefinitionId: "getFileFromUrl",
        inputs: { url: { kind: "flow-input", inputName: "site" } },
      }),
    ]),
    inputs: [
      { name: "site", payloadKind: "Text", array: false, required: true },
    ],
  });
  const uses = screen.getByRole("button", { name: /^Used in Fetch file/ });
  expect(uses.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(uses);
  expect(uses.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /^Fetch file/ }));
  expect(onSelectStep).toHaveBeenCalledWith("fetch");
});
