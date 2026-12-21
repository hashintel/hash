/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { FocusRoot, FocusStack } from "../../../../../worksheet/focus-stack";
import {
  SearchContent,
  SearchQueryProvider,
  SearchTitle,
} from "./search-panel";

import type { Place, Transition } from "@hashintel/petrinaut-core";

// A result row reads its selection once each time it renders.
const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock(
  "../../../../../../react/state/editor-context",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../../../react/state/editor-context")
      >();
    return {
      ...actual,
      useIsSelected: (id: string) => {
        rowRenders.count += 1;
        return actual.useIsSelected(id);
      },
    };
  },
);

afterEach(cleanup);

const place = (id: string, name: string, title?: string): Place => ({
  id,
  name,
  ...(title === undefined ? {} : { title }),
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (id: string, name: string, title?: string): Transition => ({
  id,
  name,
  ...(title === undefined ? {} : { title }),
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const selectItem = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

const Wrapper = ({ children }: { children: ReactNode }) => {
  const document = use(SDCPNContext);
  return (
    <SDCPNContext
      value={{
        ...document,
        petriNetDefinition: {
          ...document.petriNetDefinition,
          places: [
            place("p1", "Warehouse"),
            place("p2", "Workshop", "Assembly hall"),
          ],
          transitions: [transition("t1", "ShipWares")],
          metrics: [
            {
              id: "m1",
              name: "QueueLength",
              title: "Queue length",
              code: "return 0;",
            },
          ],
          constraints: [
            { id: "c1", name: "QueueBounded", expression: "QueueLength <= 10" },
          ],
        },
      }}
    >
      <EditorContext value={{ ...use(EditorContext), selectItem }}>
        <FocusRoot>
          <FocusStack axis="vertical">
            <SearchQueryProvider>{children}</SearchQueryProvider>
          </FocusStack>
        </FocusRoot>
      </EditorContext>
    </SDCPNContext>
  );
};

/** The search panel as its sub-view lays it out: the input in the header, the results below. */
const renderSearch = () =>
  render(
    <>
      <SearchTitle />
      <SearchContent />
    </>,
    { wrapper: Wrapper },
  );

const type = (query: string): HTMLElement => {
  const input = screen.getByPlaceholderText("Find anything…");
  fireEvent.input(input, { target: { value: query } });
  return input;
};

const resultNames = () =>
  screen.queryAllByRole("option").map((row) => row.textContent);

describe("search panel", () => {
  it("lists nothing until a query is typed", () => {
    renderSearch();

    expect(resultNames()).toEqual([]);
    expect(screen.queryByText(/match/)).toBeNull();
  });

  it("lists the entities whose name matches, with their count and category", () => {
    renderSearch();

    type("war");

    expect(screen.getByText("2 matches")).toBeTruthy();
    expect(resultNames().sort()).toEqual(["ShipWaresNode", "WarehouseNode"]);
  });

  it("finds an entity by its title and shows its name below it", () => {
    renderSearch();

    type("hall");

    const row = screen.getByRole("option");
    expect(row.textContent).toBe("Assembly hallWorkshopNode");
    // The letters the query matched are marked in the title, and the name,
    // which it did not match, is shown as it is.
    expect(
      [...row.querySelectorAll("span")]
        .filter((span) => span.children.length === 0)
        .map((span) => span.textContent),
    ).toContain("hall");
  });

  it("marks the name of a titled entity where the query matches the name", () => {
    renderSearch();

    type("workshop");

    expect(screen.getByRole("option").textContent).toBe(
      "Assembly hallWorkshopNode",
    );
  });

  it("finds the metrics and the constraints of the document, each under its category", () => {
    renderSearch();

    type("queue");

    expect(screen.getByText("2 matches")).toBeTruthy();
    expect(resultNames().sort()).toEqual([
      "Queue lengthQueueLengthMetric",
      "QueueBoundedConstraint",
    ]);

    const constraint = screen
      .getAllByRole("option")
      .find((row) => row.textContent === "QueueBoundedConstraint");
    expect(constraint).toBeDefined();
    fireEvent.click(constraint!);
    expect(selectItem).toHaveBeenLastCalledWith({
      type: "constraint",
      id: "c1",
    });
  });

  it("says so when nothing matches", () => {
    renderSearch();

    type("zzz");

    expect(screen.getByText("0 matches")).toBeTruthy();
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("reaches the results with ArrowDown, selects as arrows move, and returns to the input", () => {
    renderSearch();
    const input = type("work");
    input.focus();

    fireEvent.keyDown(input, { key: "ArrowDown" });

    const [first] = screen.getAllByRole("option");
    expect(document.activeElement).toBe(first);
    expect(selectItem).toHaveBeenLastCalledWith({ type: "place", id: "p2" });

    fireEvent.keyDown(first!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(input);
  });

  it("renders at most the two rows focus moves between", () => {
    renderSearch();
    const input = type("w");
    expect(screen.getAllByRole("option")).toHaveLength(3);
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowDown" });

    rowRenders.count = 0;
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });

    expect(document.activeElement).toBe(screen.getAllByRole("option")[1]);
    expect(rowRenders.count).toBeLessThanOrEqual(2);
  });

  it("selects the result that is clicked", () => {
    renderSearch();
    type("ship");

    fireEvent.click(screen.getByRole("option"));

    expect(selectItem).toHaveBeenLastCalledWith({
      type: "transition",
      id: "t1",
    });
  });
});
