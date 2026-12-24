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
import { definePetrinautPlugin } from "../../../../../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../../../../../plugins/plugins-test-harness";
import { SelectedItemProperties } from "../selected-item-properties";

import type { CodeProblem } from "../../../../../monaco/code-problems";
import type { PetrinautPlugin } from "../../../../../plugins/define-petrinaut-plugin";
import type { PluginVisualizer } from "../../../../../plugins/plugin-visualizer";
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

// The marks go on the editor's model: the test reads what would be marked.
vi.mock("../../../../../monaco/code-problems", () => ({
  CodeProblems: ({ problems }: { problems: readonly CodeProblem[] }) => (
    <ul aria-label="Code problems">
      {problems.map(({ message, severity = "error", span }) => (
        <li key={message}>{`${severity}: ${message} at ${span?.start}`}</li>
      ))}
    </ul>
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

/** A picture language in which a floor must hold a crate, and better two. */
const floorVisualizer: PluginVisualizer = {
  compile: (code) => {
    const crates = code.split("<crate").length - 1;
    if (crates === 0) {
      return {
        ok: false,
        diagnostics: [
          { message: "A floor needs a crate.", span: { start: 7, length: 14 } },
        ],
      };
    }
    return {
      ok: true,
      compiled: code,
      warnings:
        crates === 1
          ? [{ message: "One crate is few.", span: { start: 19, length: 6 } }]
          : [],
    };
  },
  mount: () => () => {},
};

const floorPlugin = definePetrinautPlugin(
  { id: "example.floor", name: "Floor plan", visualizer: true },
  { visualizer: floorVisualizer },
);

/** The panel on a visualizer the Floor plan plugin draws, beside `plugins`. */
const renderPluginPanel = async (plugins: readonly PetrinautPlugin[]) => {
  const rendered = renderPlugins(plugins, null);
  const { instance } = rendered;
  act(() => {
    instance.mutations.addNetVisualizer({
      id: "floor",
      name: "Floor",
      plugin: "example.floor",
      code: "return <Floor.Plan />;",
    });
  });
  const visualizer = () => instance.definition.get().visualizers?.[0];
  // The plugin reads the code before the panel has its problems to mark.
  await act(async () =>
    rendered.rerender(plugins, <Panel visualizerId={visualizer()?.id ?? ""} />),
  );
  const write = (code: string) =>
    act(async () => {
      instance.mutations.updateNetVisualizer({
        visualizerId: visualizer()?.id ?? "",
        update: { code },
      });
    });
  return { write };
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

  it("names the plugin that draws it, and marks what the plugin finds in the code", async () => {
    const { write } = await renderPluginPanel([floorPlugin]);

    expect(screen.getByText("Drawn by")).toBeDefined();
    expect(screen.getByText("Floor plan")).toBeDefined();
    const problems = () =>
      screen.queryByRole("list", { name: "Code problems" })?.textContent;
    expect(problems()).toBe("error: A floor needs a crate. at 7");

    await write("return <Floor.Plan><crate /></Floor.Plan>;");
    await waitFor(() =>
      expect(problems()).toBe("warning: One crate is few. at 19"),
    );

    await write("return <Floor.Plan><crate /><crate /></Floor.Plan>;");
    await waitFor(() => expect(problems()).toBeUndefined());
  });

  it("says that the plugin that draws it is not in the editor, and keeps its code as it is", async () => {
    await renderPluginPanel([]);

    expect(
      screen.getByText("example.floor, a plugin this editor does not have"),
    ).toBeDefined();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Code editor").value,
    ).toBe("return <Floor.Plan />;");
  });

  it("deletes it", () => {
    const { visualizers } = renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Delete visualizer" }));

    expect(visualizers().map(({ name }) => name)).toEqual(["Map"]);
    // The panel has nothing to show of what is gone.
    expect(screen.queryByLabelText("Name")).toBeNull();
  });
});
