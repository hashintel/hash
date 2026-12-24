/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../../../react/document/active-net-context";
import { useEditorActions } from "../../../../../react/state/editor-context";
import { renderPlugins } from "../../../../plugins/plugins-test-harness";
import { nextFrame } from "../../../../shared/readings.test-helpers";
import { LeftSideBar } from "./panel";

import type { ActiveNetDefinition } from "../../../../../react/document/active-net-context";
import type { ReactNode } from "react";

vi.hoisted(() => {
  // Reduced motion: a panel is in or out of view in one step, with no slide
  // to wait for.
  globalThis.matchMedia = (() => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof matchMedia;
});

// The editor saves whether the sidebar is open, a moment after it changes:
// each test starts from the settings of a first visit.
beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** Closes and opens the sidebar of the editor it is rendered in, and opens its search. */
const SidebarControls = () => {
  const { setLeftSidebarOpen, setSearchOpen } = useEditorActions();
  return (
    <>
      <button type="button" onClick={() => setLeftSidebarOpen(false)}>
        Close the sidebar
      </button>
      <button type="button" onClick={() => setLeftSidebarOpen(true)}>
        Open the sidebar
      </button>
      <button type="button" onClick={() => setSearchOpen(true)}>
        Search
      </button>
      <button type="button" onClick={() => setSearchOpen(false)}>
        Leave the search
      </button>
    </>
  );
};

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

const nodesGroup = () => screen.getByRole("option", { name: /Nodes/u });

/** The height the Nodes group gives its rows: `0px` while it is collapsed. */
const nodesHeight = () =>
  screen.getByText("No nodes").parentElement?.style.height;

it("finds the text searched for and the collapsed groups again after it was closed", async () => {
  renderPlugins(
    [],
    <>
      <SidebarControls />
      <LeftSideBar />
    </>,
  );
  fireEvent.click(nodesGroup());
  expect(nodesHeight()).toBe("0px");
  press("Search");
  fireEvent.change(screen.getByPlaceholderText("Filter the list…"), {
    target: { value: "stock" },
  });

  press("Leave the search");
  press("Close the sidebar");
  await nextFrame();
  expect(screen.queryByRole("option", { name: /Nodes/u })).toBeNull();

  press("Open the sidebar");
  expect(nodesHeight()).toBe("0px");

  press("Search");
  expect(
    screen.getByPlaceholderText<HTMLInputElement>("Filter the list…").value,
  ).toBe("stock");
});

const net: ActiveNetDefinition = {
  places: [
    {
      id: "p1",
      name: "Warehouse",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "p2",
      name: "Workshop",
      title: "Assembly hall",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "t1",
      name: "ShipWares",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

/** Gives the sidebar a net with entities to list. */
const WithNet = ({ children }: { children: ReactNode }) => (
  <ActiveNetContext value={{ ...use(ActiveNetContext), activeNet: net }}>
    {children}
  </ActiveNetContext>
);

const renderSidebar = () =>
  renderPlugins(
    [],
    <>
      <SidebarControls />
      <LeftSideBar />
    </>,
    { Around: WithNet },
  );

const filterBy = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText("Filter the list…"), {
    target: { value: text },
  });

/** The entities the tree lists, without the headers of their groups. */
const treeRows = () =>
  screen
    .getAllByRole("option")
    .filter((row) => row.style.paddingLeft !== "")
    .map((row) => row.textContent);

/** The entities the definitions list shows a cell for. */
const cellRows = () =>
  [...document.querySelectorAll("[data-cell-row]")].map((row) =>
    row.getAttribute("data-cell-row"),
  );

const markedLetters = () =>
  [...document.querySelectorAll("mark")].map((mark) => mark.textContent);

it("filters the tree in place while the search is open", () => {
  renderSidebar();
  // A group the user collapsed opens for what the search matched in it.
  fireEvent.click(nodesGroup());
  expect(treeRows()).toEqual([
    "Warehouse",
    "Assembly hallWorkshop",
    "ShipWares",
  ]);

  press("Search");
  expect(treeRows()).toEqual([
    "Warehouse",
    "Assembly hallWorkshop",
    "ShipWares",
  ]);

  filterBy("war");
  expect(screen.getByRole("status").textContent).toBe("2 matches");
  expect(treeRows()).toEqual(["Warehouse", "ShipWares"]);
  expect(markedLetters()).toEqual(["War", "War"]);
  // The mode switch gives its place to the input, and comes back with it.
  expect(screen.queryByRole("radiogroup", { name: "Sidebar mode" })).toBeNull();

  press("Leave the search");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("radiogroup", { name: "Sidebar mode" })).toBeTruthy();
  expect(markedLetters()).toEqual([]);
});

it("lists the net as definitions in its other mode, filtered by the same search", async () => {
  renderSidebar();

  fireEvent.click(screen.getByRole("radio", { name: "Definitions" }));
  await nextFrame();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(cellRows()).toEqual(["p1", "p2", "t1"]);

  press("Search");
  filterBy("war");
  expect(cellRows()).toEqual(["p1", "t1"]);
  expect(markedLetters()).toEqual(["War", "War"]);

  filterBy("nothing like it");
  expect(cellRows()).toEqual([]);
  expect(screen.getByText("No matches")).toBeTruthy();

  press("Leave the search");
  fireEvent.click(screen.getByRole("radio", { name: "Entities" }));
  await nextFrame();
  expect(treeRows()).toEqual([
    "Warehouse",
    "Assembly hallWorkshop",
    "ShipWares",
  ]);
});
