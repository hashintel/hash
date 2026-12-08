// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { ClassifySubjectField } from "./classify-subject-field";

import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("../../../../../../../shared/entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({ latestEntityTypes: [] }),
}));

const { classify } = actionDefinitions;
const renderSubject = (inputs: Record<string, StepInputSource>) => {
  const editor = createFlowEditor({
    ...flowWith([
      actionStep("classify", { actionDefinitionId: "classify", inputs }),
    ]),
    inputs: [
      {
        name: "companies",
        payloadKind: "EntityId",
        array: true,
        required: true,
      },
      { name: "selection", payloadKind: "Text", array: false, required: true },
    ],
  });
  const Field = () => {
    const { flowDefinition, problemsByStepId } = useSyncExternalStore(
      editor.subscribe,
      editor.getState,
    );
    return (
      <ClassifySubjectField
        editor={editor}
        flowDefinition={flowDefinition}
        stepId="classify"
        input={classify.inputs.find(({ name }) => name === "text")!}
        actionDefinition={classify}
        source={undefined}
        problems={(problemsByStepId.get("classify") ?? []).filter(
          ({ path }) => path[3] !== "categories",
        )}
        onSelectStart={() => {}}
      />
    );
  };
  render(<Field />);
  return editor;
};

afterEach(cleanup);

describe("ClassifySubjectField", () => {
  it("keeps a dangling Text source off a valid Entities chip while showing both problems", () => {
    renderSubject({
      text: { kind: "flow-input", inputName: "removed" },
      entities: { kind: "flow-input", inputName: "companies" },
    });

    expect(screen.getByText(/Flow inputs › Companies/)).toBeTruthy();
    expect(screen.queryByText(/no longer exists/)).toBeNull();
    expect(screen.getByText(/not both/)).toBeTruthy();
    expect(screen.getByText('The flow has no input "removed"')).toBeTruthy();
  });

  it("shows property selection guidance for Entities and clears the selection when switching to Text", async () => {
    const editor = renderSubject({
      entities: { kind: "flow-input", inputName: "companies" },
      entityProperties: { kind: "flow-input", inputName: "selection" },
    });

    expect(screen.getByText("Entity properties")).toBeTruthy();
    expect(screen.getByText(/separated by spaces/)).toBeTruthy();
    expect(screen.queryByText(/Give the property type URLs/)).toBeNull();
    fireEvent.click(screen.getByText("Text", { exact: true }));

    await waitFor(() =>
      expect(screen.queryByText("Entity properties")).toBeNull(),
    );
    const step = editor.getState().flowDefinition.steps[0];
    expect(step?.kind === "action" && step.inputs).toEqual({});
  });
});
