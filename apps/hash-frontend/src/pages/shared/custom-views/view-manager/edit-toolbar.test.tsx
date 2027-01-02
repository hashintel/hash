// @vitest-environment jsdom
import { ApolloError } from "@apollo/client";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, expect, it, vi } from "vitest";

import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { useViewEditor } from "../use-view-editor";
import { EditToolbar } from "./edit-toolbar";

import type { ViewGroup } from "../collection";

const { mutate, router } = vi.hoisted(() => ({
  mutate: vi.fn(),
  router: {
    asPath: "/airport/views/09ee7e4c-71eb-46fe-af29-7654fc6ab127/edit",
    events: { on: vi.fn(), off: vi.fn() },
  },
}));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("@apollo/client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useMutation: () => [mutate],
}));

const group = {
  kind: "entity",
  type: {
    schema: { title: "Airport" },
    metadata: {
      recordId: { baseUrl: "https://example.com/types/entity-type/airport/" },
    },
  },
  editable: true,
  views: [
    {
      id: "09ee7e4c-71eb-46fe-af29-7654fc6ab127",
      name: "Overview",
      layout: { fields: ["https://example.com/types/property-type/name/"] },
      isDefault: true,
      record: {
        entityId: "selected",
        editionId: "original",
        editable: true,
        published: true,
      },
    },
    {
      id: "abc",
      name: "Internal metrics",
      layout: { fields: [] },
      isDefault: false,
    },
  ],
} as unknown as ViewGroup;
const Toolbar = ({ saved }: { saved: () => void }) => {
  const { editor, cancel } = useViewEditor([group], false, false);
  return editor ? (
    <EditToolbar editor={editor} onCancel={cancel} onSaved={saved} />
  ) : null;
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("unpublishes just the active view and sends the edition the editor opened", async () => {
  const saved = vi.fn();
  render(<Toolbar saved={saved} />);
  const visibility = screen.getByText("Make this view public");
  expect(screen.getByText(/earlier versions/)).toBeTruthy();
  fireEvent.click(visibility);
  fireEvent.click(
    await screen.findByRole("button", { name: "Unpublish and save" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const request = mutate.mock.calls[0]![0];
  expect(request.variables.entityUpdate).toMatchObject({
    entityId: "selected",
    expectedEditionId: "original",
    propertyPatches: [
      { property: { value: "Overview" } },
      {
        path: [systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl],
        property: { value: { published: false, view: { name: "Overview" } } },
      },
    ],
  });
  expect(JSON.stringify(request)).not.toContain("Internal metrics");
});

it("leaves the draft open when a stale save conflicts", async () => {
  const saved = vi.fn();
  mutate.mockRejectedValueOnce(
    new ApolloError({
      graphQLErrors: [
        new GraphQLError("Stale edition", { extensions: { code: "CONFLICT" } }),
      ],
    }),
  );
  render(<Toolbar saved={saved} />);
  fireEvent.click(screen.getByText("Make this view public"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Unpublish and save" }),
  );
  expect(
    await screen.findByText(/Someone else changed this view/),
  ).toBeTruthy();
  expect(saved).not.toHaveBeenCalled();
});

it("protects removal with the same opened edition as a save", async () => {
  const saved = vi.fn();
  render(<Toolbar saved={saved} />);
  fireEvent.click(screen.getByRole("button", { name: "Remove view" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Remove for everyone" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(mutate).toHaveBeenCalledWith({
    variables: { entityId: "selected", expectedEditionId: "original" },
  });
});
