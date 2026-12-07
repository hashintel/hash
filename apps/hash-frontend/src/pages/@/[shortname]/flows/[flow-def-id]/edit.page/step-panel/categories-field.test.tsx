// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { CategoriesField } from "./categories-field";

import type { Category } from "@local/hash-isomorphic-utils/flows/category";

vi.mock("./input-field", () => ({ InputField: () => null }));

const { classify } = actionDefinitions;
const categoriesInput = classify.inputs.find(
  ({ name }) => name === "categories",
)!;
const stepId = "classify";

const renderField = (categories: Category[]) => {
  const source = {
    kind: "constant",
    payload: { kind: "Category", value: categories },
  } as const;
  const editor = createFlowEditor({
    name: "Test flow",
    description: "",
    inputs: [],
    outputs: [],
    steps: [
      {
        kind: "action",
        actionDefinitionId: "classify",
        description: "",
        stepId,
        inputs: { categories: source },
      },
    ],
  });

  render(
    <CategoriesField
      actionDefinition={classify}
      editor={editor}
      flowDefinition={editor.getState().flowDefinition}
      input={categoriesInput}
      source={source}
      stepId={stepId}
      problems={[]}
      onSelectStart={() => {}}
    />,
  );
};

afterEach(cleanup);

describe("CategoriesField", () => {
  it("lets categories with only names be changed", () => {
    renderField([{ name: "Organisation" }, { name: "Other" }]);

    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.queryByText("Choose new categories")).toBeNull();
  });

  it("shows categories as they were saved, to be replaced but not changed, when one has a description", () => {
    const categories = [
      { name: "Organisation", description: "A company's domain" },
      { name: "Other" },
    ];
    renderField(categories);

    expect(screen.getByText(JSON.stringify(categories))).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Choose new categories")).toBeTruthy();
  });
});
