// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { maxCategories } from "@local/hash-isomorphic-utils/flows/category";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { CategoriesField } from "./categories-field";

import type { Category } from "@local/hash-isomorphic-utils/flows/category";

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

  it("shows more categories than the step takes as they were saved, and as many as it takes to be changed", () => {
    const tooMany = Array.from({ length: maxCategories + 1 }, (_, index) => ({
      name: `Category ${index}`,
    }));
    renderField(tooMany);

    expect(screen.getByText(JSON.stringify(tooMany))).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();

    renderField(tooMany.slice(1));

    expect(screen.getByRole("textbox")).toBeTruthy();
  });
});
