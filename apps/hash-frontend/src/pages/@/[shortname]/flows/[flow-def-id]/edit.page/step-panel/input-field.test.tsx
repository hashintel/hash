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

import type {
  ActionStepDefinition,
  StepDefinition,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";

vi.mock("../../../../../../../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({ latestEntityTypes: [] }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Take first's Items field, taking `items` from a flow input that may not be given, as the editor saves it. */
const renderItemsField = (
  items: StepInputSource,
  {
    runAfter,
    earlierSteps = [],
  }: Pick<ActionStepDefinition<string>, "runAfter"> & {
    earlierSteps?: StepDefinition<string>[];
  } = {},
) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const editor = createFlowEditor({
    ...flowWith([
      actionStep("take", {
        actionDefinitionId: "takeFirst",
        inputs: { items },
        runAfter,
      }),
      ...earlierSteps,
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

  return () => {
    const saved = editor.getState().flowDefinition.steps[0];
    return saved?.kind === "action" ? saved.inputs.items : undefined;
  };
};

const primary = {
  kind: "flow-input",
  inputName: "original",
  wrap: true,
} as const;

it("offers a scalar fallback for a wrapped value and resets the choice on changing the primary", async () => {
  const getSaved = renderItemsField({ ...primary, whenMissing: "skip" });
  fireEvent.click(screen.getByText("Use another value"));
  fireEvent.click(screen.getByRole("button", { name: /^Fallback for Items:/ }));
  fireEvent.click(await screen.findByText("Backup"));
  await screen.findByRole("button", { name: /^Fallback for Items: .*Backup/ });
  expect(getSaved()).toEqual({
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

it("picks neither choice for a value that became optional with none saved, and saves Skip this step once picked", async () => {
  /* As a flow input changed from required to optional leaves its connection. */
  const getSaved = renderItemsField(primary);

  expect(screen.queryByRole("radio", { checked: true })).toBeNull();

  fireEvent.click(screen.getByText("Skip this step"));

  await waitFor(() =>
    expect(getSaved()).toEqual({ ...primary, whenMissing: "skip" }),
  );
  expect(
    screen.getByRole("radio", { name: "Skip this step", checked: true }),
  ).toBeTruthy();
});

it("picks Skip this step for an output that's only missing when its step is skipped", () => {
  /* `first` runs on one path of the If, and `take` runs where both paths rejoin. */
  renderItemsField(
    { kind: "step-output", stepId: "first", outputName: "items" },
    {
      runAfter: [{ stepId: "first" }, { stepId: "check", outputName: "false" }],
      earlierSteps: [
        actionStep("first", {
          actionDefinitionId: "takeFirst",
          inputs: { items: { kind: "flow-input", inputName: "list" } },
          runAfter: [{ stepId: "check", outputName: "true" }],
        }),
        actionStep("check", { actionDefinitionId: "if" }),
      ],
    },
  );

  expect(
    screen.getByRole("radio", { name: "Skip this step", checked: true }),
  ).toBeTruthy();
});
