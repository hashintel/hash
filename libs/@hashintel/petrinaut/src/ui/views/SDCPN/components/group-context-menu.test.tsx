/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { EditorContext } from "../../../../react/state/editor-context";
import { GroupContextMenu } from "./group-context-menu";

import type { SelectionMap } from "@hashintel/petrinaut-core";

/** The mutations the menu's entries run, each saying it went through. */
const mutations = vi.hoisted(() => ({
  addGroup: vi.fn(() => true),
  ungroup: vi.fn(() => true),
  moveToGroup: vi.fn(() => true),
}));

vi.mock("../../../../react/editing/use-petrinaut-mutations", () => ({
  usePetrinautMutations: () => mutations,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const place = (id: string, groupId?: string) => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

/** `inside` is in the group `cell`; `outside` is in no group. */
const activeNet = {
  places: [place("inside", "cell"), place("outside")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
  groups: [{ id: "cell", name: "Cell" }],
};

const openMenuWith = (selection: SelectionMap) => {
  const selectItem = vi.fn();
  const Selecting = ({ children }: { children: ReactNode }) => (
    <ActiveNetContext value={{ ...use(ActiveNetContext), activeNet }}>
      <EditorContext value={{ ...use(EditorContext), selection, selectItem }}>
        {children}
      </EditorContext>
    </ActiveNetContext>
  );
  render(
    <GroupContextMenu>
      <div>canvas</div>
    </GroupContextMenu>,
    { wrapper: Selecting },
  );
  fireEvent.contextMenu(screen.getByText("canvas"));
  return { selectItem };
};

const entry = (name: string) => screen.getByRole("menuitem", { name });

describe("GroupContextMenu", () => {
  it("groups the selection from a right-click, and selects the new group", async () => {
    const { selectItem } = openMenuWith(
      new Map([["outside", { type: "place", id: "outside" }]]),
    );

    await screen.findByRole("menu");
    // A node in no group has no group to leave.
    expect(entry("Ungroup").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(entry("Group"));

    // The menu reports the pick once it has closed.
    await waitFor(() =>
      expect(mutations.addGroup).toHaveBeenCalledExactlyOnceWith({
        id: expect.any(String) as string,
        members: [{ type: "place", id: "outside" }],
      }),
    );
    expect(selectItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "group" }),
    );
  });

  it("ungroups a selected group", async () => {
    openMenuWith(new Map([["cell", { type: "group", id: "cell" }]]));

    await screen.findByRole("menu");
    fireEvent.click(entry("Ungroup"));

    await waitFor(() =>
      expect(mutations.ungroup).toHaveBeenCalledExactlyOnceWith({
        groupId: "cell",
      }),
    );
  });

  it("lists both entries for a selection it can do nothing with, disabled", async () => {
    openMenuWith(new Map());

    await screen.findByRole("menu");
    expect(entry("Group").getAttribute("aria-disabled")).toBe("true");
    expect(entry("Ungroup").getAttribute("aria-disabled")).toBe("true");
  });
});
