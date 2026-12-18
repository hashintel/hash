/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SimulationContext } from "../../../../../../react/simulation/context";
import { renderPlugins } from "../../../../../plugins/plugins-test-harness";
import { SelectedItemProperties } from "../selected-item-properties";

import type { ReactNode } from "react";

// The editor needs a canvas of its own: the test reads what it is given.
vi.mock("../../../../../monaco/code-editor", () => ({
  CodeEditor: ({ path, value }: { path: string; value: string }) => (
    <textarea
      aria-label="Code editor"
      data-path={path}
      value={value}
      readOnly
    />
  ),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

/** A run that has finished, which makes the rest of the editor read-only. */
const CompleteRun = ({ children }: { children: ReactNode }) => (
  <SimulationContext value={{ ...use(SimulationContext), state: "Complete" }}>
    {children}
  </SimulationContext>
);

/** The panel on one visualizer of the root net, as the selection names it. */
const Panel = ({ visualizerId }: { visualizerId: string }) => (
  <SelectedItemProperties
    panelTarget={{
      kind: "single",
      item: { type: "visualizer", id: visualizerId },
    }}
  />
);

const renderPanel = ({ duringRun = false }: { duringRun?: boolean } = {}) => {
  const rendered = renderPlugins([], null, {
    Around: duringRun ? CompleteRun : undefined,
  });
  const { instance } = rendered;
  act(() => {
    instance.mutations.addNetVisualizer({
      id: "map",
      name: "Map",
      code: "return null; // map",
    });
    instance.mutations.addNetVisualizer({
      id: "queues",
      name: "Queues",
      code: "return null; // queues",
    });
  });
  const visualizers = () => instance.definition.get().visualizers ?? [];
  // Core gives the visualizers ids of its own.
  const queues = visualizers().find(({ name }) => name === "Queues");
  rendered.rerender([], <Panel visualizerId={queues?.id ?? ""} />);
  return { visualizers };
};

const commit = (label: string, value: string) => {
  const field = screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

describe("the properties of a visualizer", () => {
  it("shows what the visualizer goes by and its code", () => {
    renderPanel();

    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
      "Queues",
    );
    const code = screen.getByLabelText<HTMLTextAreaElement>("Code editor");
    expect(code.value).toBe("return null; // queues");
    expect(code.dataset.path).toContain("net-visualizers");
  });

  it("renames it, and gives it a title and a description", () => {
    const { visualizers } = renderPanel();

    commit("Name", "Lines");
    commit("Title", "Waiting lines");
    commit("Description", "Who waits where");

    expect(visualizers()[1]).toMatchObject({
      name: "Lines",
      title: "Waiting lines",
      description: "Who waits where",
    });
  });

  it("refuses the name of another visualizer of the net", () => {
    const { visualizers } = renderPanel();

    commit("Name", "Map");

    expect(visualizers().map(({ name }) => name)).toEqual(["Map", "Queues"]);
  });

  it("stays editable while a run makes the net read-only", () => {
    const { visualizers } = renderPanel({ duringRun: true });

    commit("Title", "Waiting lines");

    expect(visualizers()[1]?.title).toBe("Waiting lines");
  });

  it("moves it to the first place of its net, and deletes it", async () => {
    const { visualizers } = renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Move to first" }),
    );

    // The menu calls an item's handler once it has closed.
    await waitFor(() =>
      expect(visualizers().map(({ name }) => name)).toEqual(["Queues", "Map"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete visualizer" }));

    expect(visualizers().map(({ name }) => name)).toEqual(["Map"]);
    // The panel has nothing to show of what is gone.
    expect(screen.queryByLabelText("Name")).toBeNull();
  });
});
