/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useOpenVisualizer } from "../../../../../../react/state/use-open-net-visualizers";
import { renderPlugins } from "../../../../../plugins/plugins-test-harness";
import { VisualizersHeaderAction, VisualizersList } from "./visualizers-list";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

/** Names the visualizer that is open, as the properties panel and the canvas region read it. */
const OpenProbe = () => {
  const open = useOpenVisualizer();
  return <output aria-label="Open">{open?.name ?? "none"}</output>;
};

const renderList = (options: { readonly?: boolean } = {}) =>
  renderPlugins(
    [],
    <>
      <OpenProbe />
      <VisualizersHeaderAction />
      <VisualizersList />
    </>,
    options,
  );

const addVisualizers = (instance: ReturnType<typeof renderList>["instance"]) =>
  act(() => {
    instance.mutations.addNetVisualizer({
      id: "map",
      name: "Map",
      code: "return null;",
    });
    instance.mutations.addNetVisualizer({
      id: "queues",
      name: "Queues",
      title: "Waiting lines",
      code: "return null;",
    });
  });

/** A row by the text it opens with: its accessible name goes on with its button's. */
const row = (name: string) =>
  screen.getByRole("option", {
    name: (accessibleName) => accessibleName.startsWith(name),
  });
const openName = () => screen.getByRole("status", { name: "Open" }).textContent;

describe("the Visualizers list", () => {
  it("says a net has none, and opens the one its header adds", () => {
    const { instance } = renderList();

    expect(screen.getByText(/No visualizer yet/u)).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add visualizer" }));

    const [added] = instance.definition.get().visualizers ?? [];
    expect(added?.name).toBe("Visualizer1");
    expect(row("Visualizer1").getAttribute("aria-selected")).toBe("true");
    expect(openName()).toBe("Visualizer1");
  });

  it("lists the net's visualizers in order, a title over its name", () => {
    const { instance } = renderList();
    addVisualizers(instance);

    expect(screen.getAllByRole("option")).toEqual([
      row("Map"),
      row("Waiting lines"),
    ]);
    expect(row("Waiting lines").textContent).toContain("Waiting linesQueues");
    expect(openName()).toBe("none");
  });

  it("opens a visualizer on a click or on Enter", () => {
    const { instance } = renderList();
    addVisualizers(instance);

    fireEvent.click(row("Waiting lines"));
    expect(openName()).toBe("Queues");
    expect(row("Waiting lines").getAttribute("aria-selected")).toBe("true");
    expect(row("Map").getAttribute("aria-selected")).toBe("false");

    fireEvent.keyDown(row("Map"), { key: "Enter" });
    expect(openName()).toBe("Map");
  });

  it("deletes a visualizer from its row or with the Delete key", () => {
    const { instance } = renderList();
    addVisualizers(instance);
    const names = () =>
      (instance.definition.get().visualizers ?? []).map(({ name }) => name);
    fireEvent.click(row("Map"));

    fireEvent.click(
      within(row("Map")).getByRole("button", { name: "Delete visualizer" }),
    );

    expect(names()).toEqual(["Queues"]);
    // What is gone is open no longer.
    expect(openName()).toBe("none");

    fireEvent.keyDown(row("Waiting lines"), { key: "Delete" });

    expect(names()).toEqual([]);
    expect(screen.getByText(/No visualizer yet/u)).toBeTruthy();
  });

  it("adds none to a read-only document", () => {
    renderList({ readonly: true });

    expect(
      screen
        .getByRole("button", { name: "Add visualizer" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});
