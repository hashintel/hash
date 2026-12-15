// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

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

  const Field = () => {
    const state = useSyncExternalStore(editor.subscribe, editor.getState);
    const step = state.flowDefinition.steps[0];
    return (
      <CategoriesField
        actionDefinition={classify}
        editor={editor}
        flowDefinition={state.flowDefinition}
        input={categoriesInput}
        source={step?.kind === "action" ? step.inputs.categories : undefined}
        stepId={stepId}
        problems={[]}
        onSelectStart={() => {}}
      />
    );
  };

  render(<Field />);
  return editor;
};

beforeAll(() => {
  /* JSDOM has no layout or scrolling. */
  HTMLElement.prototype.scrollIntoView = () => {};
});

afterEach(cleanup);

describe("CategoriesField", () => {
  it("lets categories with only names be changed", () => {
    renderField([{ name: "Organisation" }, { name: "Other" }]);

    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.queryByText("Choose new categories")).toBeNull();
  });

  it("keeps an attempted category at the limit and lets it replace a removed category", async () => {
    const editor = renderField(
      Array.from({ length: maxCategories }, (_, index) => ({
        name: `Category ${index}`,
      })),
    );
    const textbox = () => screen.getByRole<HTMLInputElement>("textbox");
    expect(textbox().getAttribute("aria-required")).toBe("true");
    expect(screen.getByText(/20-category limit is reached/)).toBeTruthy();

    await act(() => {
      textbox().focus();
      return Promise.resolve();
    });
    fireEvent.input(textbox(), { target: { value: "Replacement" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(textbox().value).toBe("Replacement");

    fireEvent.click(screen.getByRole("button", { name: "Remove Category 0" }));
    fireEvent.keyDown(textbox(), { key: "Enter" });
    await waitFor(() => expect(textbox().value).toBe(""));
    const step = editor.getState().flowDefinition.steps[0];
    expect(step?.kind === "action" && step.inputs.categories).toEqual({
      kind: "constant",
      payload: {
        kind: "Category",
        value: [
          ...Array.from({ length: maxCategories - 1 }, (_, index) => ({
            name: `Category ${index + 1}`,
          })),
          { name: "Replacement" },
        ],
      },
    });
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
