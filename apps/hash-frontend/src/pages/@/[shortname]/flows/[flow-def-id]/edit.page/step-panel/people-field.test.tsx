// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { PeopleField } from "./people-field";

import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("../../../../../../../components/hooks/use-users", () => ({
  useUsers: () => ({ users: [], loading: false }),
}));

afterEach(cleanup);

it("does not silently redirect a malformed reviewer list to the run user", () => {
  const source: StepInputSource = {
    kind: "constant",
    payload: { kind: "EntityId", value: ["not an entity id"] },
  };
  const step = actionStep("review", {
    actionDefinitionId: "askAPerson",
    inputs: { assignees: source },
  });
  const editor = createFlowEditor(flowWith([step]));
  render(
    <PeopleField
      editor={editor}
      stepId="review"
      source={source}
      problems={[]}
    />,
  );
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByText(/Some people couldn't be loaded/)).toBeTruthy();
  expect(editor.getState().flowDefinition.steps[0]).toMatchObject({
    inputs: { assignees: source },
  });
  fireEvent.click(screen.getByRole("button", { name: "Clear people" }));
  expect(editor.getState().flowDefinition.steps[0]).toHaveProperty(
    "inputs",
    {},
  );
});
