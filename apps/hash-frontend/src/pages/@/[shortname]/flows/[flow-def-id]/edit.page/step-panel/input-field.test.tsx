// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { InputField } from "./input-field";

vi.mock("../../../../../../../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({ latestEntityTypes: [] }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("offers a scalar fallback for a wrapped value and resets the choice on changing the primary", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const primary = {
    kind: "flow-input",
    inputName: "original",
    wrap: true,
  } as const;
  const editor = createFlowEditor({
    ...flowWith([
      actionStep("take", {
        actionDefinitionId: "takeFirst",
        inputs: { items: { ...primary, whenMissing: "skip" } },
      }),
    ]),
    inputs: [
      { name: "original", payloadKind: "Text", array: false, required: false },
      { name: "backup", payloadKind: "Text", array: false, required: true },
      { name: "list", payloadKind: "Text", array: true, required: false },
    ],
  });
  const Field = () => {
    const { flowDefinition } = useSyncExternalStore(
      editor.subscribe,
      editor.getState,
    );
    const step = flowDefinition.steps[0];
    const { takeFirst } = actionDefinitions;
    return (
      <InputField
        editor={editor}
        flowDefinition={flowDefinition}
        stepId="take"
        input={takeFirst.inputs.find(({ name }) => name === "items")!}
        actionDefinition={takeFirst}
        source={step?.kind === "action" ? step.inputs.items : undefined}
        problems={[]}
        onSelectStart={() => {}}
      />
    );
  };
  render(<Field />);
  fireEvent.click(screen.getByText("Use another value"));
  fireEvent.click(screen.getByRole("button", { name: /^Fallback for Items:/ }));
  fireEvent.click(await screen.findByText("Backup"));
  await screen.findByRole("button", { name: /^Fallback for Items: .*Backup/ });
  const saved = editor.getState().flowDefinition.steps[0];
  expect(saved?.kind === "action" && saved.inputs.items).toEqual({
    kind: "fallback",
    primary,
    fallback: { kind: "flow-input", inputName: "backup", wrap: true },
  });

  fireEvent.click(screen.getByRole("button", { name: /^Items:/ }));
  fireEvent.click(await screen.findByText("List"));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: /^Fallback for Items:/ }),
    ).toBeNull(),
  );
  expect(
    screen.getByRole("radio", { name: "Skip this step", checked: true }),
  ).toBeTruthy();
});
