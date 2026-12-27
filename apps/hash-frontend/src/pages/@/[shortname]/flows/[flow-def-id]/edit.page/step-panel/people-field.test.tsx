// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { PeopleField } from "./people-field";

import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

const users = vi.hoisted(() =>
  ["alex1", "alex2"].map((shortname, index) => ({
    displayName: "Alex Lee",
    shortname,
    accountSignupComplete: true,
    entity: {
      metadata: {
        recordId: {
          entityId: `11111111-1111-4111-8111-111111111111~22222222-2222-4222-8222-22222222222${index}`,
        },
      },
    },
  })),
);

const useUsers = vi.hoisted(() =>
  vi.fn(
    (): {
      users?: typeof users;
      loading: boolean;
      error?: Error;
      refetch?: () => void;
    } => ({
      users,
      loading: false,
    }),
  ),
);

vi.mock("../../../../../../../components/hooks/use-users", () => ({
  useUsers,
}));

afterEach(cleanup);

const renderPeople = (ids: string[]) => {
  const source: StepInputSource = {
    kind: "constant",
    payload: { kind: "EntityId", value: ids },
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
  return editor;
};

it.each([
  { state: "initial load", cached: undefined },
  { state: "refresh with an incomplete cache", cached: users.slice(0, 1) },
])(
  "offers retry instead of clearing saved reviewers after a failed $state",
  ({ cached }) => {
    const refetch = vi.fn();
    useUsers.mockReturnValueOnce({
      users: cached,
      loading: false,
      error: new Error("Offline"),
      refetch,
    });
    const ids = users.map(({ entity }) => entity.metadata.recordId.entityId);
    const editor = renderPeople(ids);
    expect(screen.queryByText("Clear people")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(editor.getState().flowDefinition.steps[0]).toMatchObject({
      inputs: { assignees: { payload: { value: ids } } },
    });
  },
);

it("allows clearing a missing reviewer after a successful refresh", () => {
  useUsers.mockReturnValueOnce({ users: users.slice(0, 1), loading: false });
  renderPeople(users.map(({ entity }) => entity.metadata.recordId.entityId));
  expect(screen.getByRole("button", { name: "Clear people" })).toBeTruthy();
});

it("keeps saved reviewers while the cached directory is incomplete", () => {
  useUsers.mockReturnValueOnce({ users: users.slice(0, 1), loading: true });
  const ids = users.map(({ entity }) => entity.metadata.recordId.entityId);
  const editor = renderPeople(ids);
  expect(screen.getByPlaceholderText("Loading people…")).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.queryByText("Clear people")).toBeNull();
  expect(editor.getState().flowDefinition.steps[0]).toMatchObject({
    inputs: { assignees: { payload: { value: ids } } },
  });
});

it("distinguishes namesakes and removes only the person picked", () => {
  const ids = users.map(({ entity }) => entity.metadata.recordId.entityId);
  const editor = renderPeople(ids);
  expect(screen.getByText("@alex1")).toBeTruthy();
  expect(screen.getByText("@alex2")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Alex Lee (@alex1)" }),
  );
  expect(editor.getState().flowDefinition.steps[0]).toMatchObject({
    inputs: {
      assignees: { payload: { kind: "EntityId", value: ids.slice(1) } },
    },
  });
});

it("does not silently redirect a malformed reviewer list to the run user", () => {
  const editor = renderPeople(["not an entity id"]);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByText(/Some people couldn't be loaded/)).toBeTruthy();
  expect(editor.getState().flowDefinition.steps[0]).toMatchObject({
    inputs: { assignees: { payload: { value: ["not an entity id"] } } },
  });
  fireEvent.click(screen.getByRole("button", { name: "Clear people" }));
  expect(editor.getState().flowDefinition.steps[0]).toHaveProperty(
    "inputs",
    {},
  );
});
