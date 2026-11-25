/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Activity, use, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { unavailableActualMode } from "@hashintel/petrinaut-core";

import {
  ActualModeContext,
  type ActualModeContextValue,
} from "../../../../../react/host/actual-mode-context";
import {
  SimulationContext,
  type SimulationState,
} from "../../../../../react/simulation/context";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../react/state/editor-context";
import { definePetrinautPlugin } from "../../../../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../../../../plugins/plugins-test-harness";
import { BottomPanel } from "./panel";

import type { ReactNode } from "react";

// The timelines draw charts, which this file does not look at.
vi.mock("./subviews/timeline/run-timeline", () => ({
  EventTimeline: () => "Timeline of the run",
}));
vi.mock("./subviews/timeline/timeline-header-actions", () => ({
  EventTimelineHeaderActions: () => null,
}));
vi.mock("./subviews/timeline/actual-timeline", () => ({
  ActualTimeline: () => "Timeline of the execution",
}));

// The editor stores whether its panel is open and on which tab in the user's
// settings, and the next test's editor would start from them.
beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** Opens the bottom panel of the editor it is rendered in. */
const WithPanelOpen = ({ children }: { children: ReactNode }) => {
  const { setBottomPanelOpen } = useEditorActions();
  useEffect(() => setBottomPanelOpen(true), [setBottomPanelOpen]);
  return children;
};

const notesPlugin = definePetrinautPlugin(
  {
    id: "test.notes",
    name: "Notes",
    bottomPanelViews: { notes: { title: "Notes" } },
  },
  {
    bottomPanelViews: {
      notes: {
        content: "Nothing noted",
        headerAction: <button type="button">Clear notes</button>,
      },
    },
  },
);

const view = (
  <WithPanelOpen>
    <BottomPanel />
  </WithPanelOpen>
);

/** Says whether the editor's bottom panel is open, and enters and leaves Actual mode. */
const EditorProbe = () => {
  const isOpen = useEditorState((editor) => editor.isBottomPanelOpen);
  const { setGlobalMode } = useEditorActions();
  return (
    <>
      <output aria-label="Bottom panel">{isOpen ? "open" : "closed"}</output>
      <button type="button" onClick={() => setGlobalMode("actual")}>
        Enter Actual mode
      </button>
      <button type="button" onClick={() => setGlobalMode("edit")}>
        Leave Actual mode
      </button>
    </>
  );
};

const WithRun = ({
  simulationState,
  actualMode,
  children,
}: {
  simulationState: SimulationState;
  actualMode: ActualModeContextValue;
  children: ReactNode;
}) => (
  <SimulationContext
    value={{ ...use(SimulationContext), state: simulationState }}
  >
    <ActualModeContext value={actualMode}>{children}</ActualModeContext>
  </SimulationContext>
);

const streamingExecution: ActualModeContextValue = {
  available: true,
  source: { id: "execution" },
  status: "streaming",
  title: null,
  definition: null,
  initialState: {},
  transitionFirings: [],
  timelineStartedAtMs: null,
  timelineNowMs: null,
  error: null,
};

/** The closed panel of an editor whose run and reported execution are as given. */
const panelWith = (
  simulationState: SimulationState,
  actualMode: ActualModeContextValue = unavailableActualMode,
) => (
  <WithRun simulationState={simulationState} actualMode={actualMode}>
    <EditorProbe />
    <BottomPanel />
  </WithRun>
);

/**
 * The panel of a run that one click ends while it picks the Diagnostics tab:
 * the run's state lives in a context, the tab in the editor's state.
 */
const PanelOfStoppableRun = () => {
  const [simulationState, setSimulationState] =
    useState<SimulationState>("Running");
  const { setActiveBottomPanelTab } = useEditorActions();
  return (
    <WithRun
      simulationState={simulationState}
      actualMode={unavailableActualMode}
    >
      <button
        type="button"
        onClick={() => {
          setActiveBottomPanelTab("diagnostics");
          setSimulationState("NotRun");
        }}
      >
        Stop and show Diagnostics
      </button>
      <BottomPanel />
    </WithRun>
  );
};

const panelState = () => screen.getByRole("status", { name: "Bottom panel" });

const tabNames = () =>
  screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"));
const selectedTab = () =>
  screen
    .getAllByRole("tab")
    .find((tab) => tab.getAttribute("aria-selected") === "true")
    ?.getAttribute("aria-label");

/** Clicks a tab, and waits for the tabs to select it. */
const pickTab = async (name: string) => {
  fireEvent.click(screen.getByRole("tab", { name }));
  await waitFor(() => expect(selectedTab()).toBe(name));
};

describe("BottomPanel", () => {
  it("shows a plugin's view as a tab after its own, with its content and header action", async () => {
    renderPlugins([notesPlugin], view);

    expect(tabNames()).toEqual([
      "Diagnostics",
      "Simulation Settings",
      "Visualizer",
      "Notes",
    ]);
    expect(screen.queryByText("Nothing noted")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear notes" })).toBeNull();

    await pickTab("Notes");

    expect(screen.getByRole("tabpanel").textContent).toBe("Nothing noted");
    expect(screen.getByRole("button", { name: "Clear notes" })).toBeTruthy();
  });

  it("starts an own tab at the top after a scrolled tab of a plugin", async () => {
    renderPlugins([notesPlugin], view);
    await pickTab("Notes");
    screen.getByRole("tabpanel").scrollTop = 40;

    await pickTab("Diagnostics");

    expect(screen.getByRole("tabpanel").scrollTop).toBe(0);
  });

  it("has no scroller between the focusable tabpanel and a tab's content", async () => {
    renderPlugins([notesPlugin], view);
    await pickTab("Notes");

    const tabpanel = screen.getByRole("tabpanel");
    expect(tabpanel.tabIndex).toBe(0);
    expect(screen.getByText("Nothing noted")).toBe(tabpanel);
  });

  it("returns to its first tab when the plugin of the active one stops", async () => {
    const { rerender } = renderPlugins([notesPlugin], view);
    await pickTab("Notes");

    rerender([]);

    expect(tabNames()).toEqual([
      "Diagnostics",
      "Simulation Settings",
      "Visualizer",
    ]);
    expect(selectedTab()).toBe("Diagnostics");
    expect(screen.queryByText("Nothing noted")).toBeNull();
  });

  it("keeps the tab picked in the update that ends the run", () => {
    renderPlugins([], <PanelOfStoppableRun />);
    expect(selectedTab()).toBe("Timeline");

    fireEvent.click(
      screen.getByRole("button", { name: "Stop and show Diagnostics" }),
    );

    expect(tabNames()).toEqual([
      "Diagnostics",
      "Simulation Settings",
      "Visualizer",
    ]);
    expect(selectedTab()).toBe("Diagnostics");
  });

  it("opens on the Timeline when a run starts", () => {
    const { rerender } = renderPlugins([], panelWith("NotRun"));
    expect(panelState().textContent).toBe("closed");
    // A closed panel is not mounted.
    expect(screen.queryByRole("tab")).toBeNull();

    rerender([], panelWith("Running"));

    expect(panelState().textContent).toBe("open");
    expect(tabNames()).toEqual([
      "Diagnostics",
      "Simulation Settings",
      "Timeline",
      "Visualizer",
    ]);
    expect(selectedTab()).toBe("Timeline");
    expect(screen.getByRole("tabpanel").textContent).toBe(
      "Timeline of the run",
    );
  });

  it("keeps the tab picked during a run when the canvas comes back into view", async () => {
    const canvasView = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>{panelWith("Running")}</Activity>
    );
    const { rerender } = renderPlugins([], canvasView("visible"));
    await pickTab("Diagnostics");

    rerender([], canvasView("hidden"));
    rerender([], canvasView("visible"));

    expect(selectedTab()).toBe("Diagnostics");
  });

  it("opens on the Actual timeline when a reported execution starts", () => {
    const { rerender } = renderPlugins([], panelWith("NotRun"));
    fireEvent.click(screen.getByRole("button", { name: "Enter Actual mode" }));
    expect(panelState().textContent).toBe("closed");

    rerender([], panelWith("NotRun", streamingExecution));

    expect(panelState().textContent).toBe("open");
    expect(tabNames()).toEqual(["Timeline", "Events", "Visualizer"]);
    expect(selectedTab()).toBe("Timeline");
    expect(screen.getByRole("tabpanel").textContent).toBe(
      "Timeline of the execution",
    );
  });

  it("returns to Diagnostics when the editor leaves Actual mode", () => {
    renderPlugins([], panelWith("NotRun", streamingExecution));
    fireEvent.click(screen.getByRole("button", { name: "Enter Actual mode" }));
    expect(selectedTab()).toBe("Timeline");

    fireEvent.click(screen.getByRole("button", { name: "Leave Actual mode" }));

    expect(tabNames()).toEqual([
      "Diagnostics",
      "Simulation Settings",
      "Visualizer",
    ]);
    expect(selectedTab()).toBe("Diagnostics");
  });
});
