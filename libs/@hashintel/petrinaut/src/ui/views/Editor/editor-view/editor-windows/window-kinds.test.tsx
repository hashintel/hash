/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ReactNode, use } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import {
  type ExperimentRecord,
  ExperimentsContext,
} from "../../../../../react/experiments/context";
import { makeExperiment } from "../../panels/SimulateView/experiments/experiments-story-fixtures";
import { EditorWindows } from "../editor-windows";
import { WindowsEditor } from "../editor-windows.test-helpers";
import { windowKinds } from "./window-kinds";

import type { EditorContextValue } from "../../../../../react/state/editor-context";
import type { OpenWindow } from "../../../../../react/state/open-windows";

// uPlot cannot mount in jsdom, so the timeline prints what it was handed.
vi.mock(
  "../../panels/SimulateView/experiments/results/metric-timeline/experiment-metric-timeline",
  () => ({
    ExperimentMetricTimeline: ({ frames }: { frames: readonly unknown[] }) => (
      <div data-testid="metric-timeline">{frames.length} frames</div>
    ),
  }),
);

afterEach(cleanup);

const experiment = makeExperiment(1, {
  status: "complete",
  metricSpecs: [
    {
      kind: "placeTokenCountMean",
      id: "infected",
      label: "Infected",
      placeId: toPetrinautId("place__infected"),
      runOutput: { type: "distribution", binning: "exact" },
    },
    {
      kind: "placeTokenCountMean",
      id: "recovered",
      label: "Recovered",
      placeId: toPetrinautId("place__recovered"),
    },
  ],
});

/** The experiments the windows read their records from. */
const Experiments = ({
  experiments,
  children,
}: {
  experiments: readonly ExperimentRecord[];
  children: ReactNode;
}) => (
  <ExperimentsContext value={{ ...use(ExperimentsContext), experiments }}>
    {children}
  </ExperimentsContext>
);

const editorWith = (
  windows: readonly OpenWindow[],
  experiments: readonly ExperimentRecord[],
  overrides?: Partial<EditorContextValue>,
) => (
  <Experiments experiments={experiments}>
    <WindowsEditor initial={windows} overrides={overrides}>
      <EditorWindows kinds={windowKinds} />
    </WindowsEditor>
  </Experiments>
);

const experimentWindow: OpenWindow = {
  kind: "experiment",
  experimentId: experiment.id,
};

describe("an experiment's window", () => {
  test("shows the experiment's results under its name", () => {
    render(editorWith([experimentWindow], [experiment]));
    const window = screen.getByRole("dialog", { name: experiment.name });

    expect(within(window).getByText(experiment.name)).toBeTruthy();
    expect(within(window).getAllByText("Complete").length).toBeGreaterThan(0);
    expect(within(window).getByText("Infected")).toBeTruthy();
    expect(within(window).getByText("Recovered")).toBeTruthy();
    expect(within(window).getAllByTestId("metric-timeline")).toHaveLength(2);
  });

  test("has no control of the Simulate panel, and the results header is its title bar", () => {
    render(editorWith([experimentWindow], [experiment]));
    const window = screen.getByRole("dialog", { name: experiment.name });

    expect(
      within(window).queryByRole("button", {
        name: "Open experiment in a window",
      }),
    ).toBeNull();
    expect(
      within(window).getByText(experiment.name).closest("[data-window-bar]"),
    ).not.toBeNull();
  });

  test("Return to Simulate shows the experiment in Simulate and closes the window", () => {
    const navigateTo = vi.fn();
    render(editorWith([experimentWindow], [experiment], { navigateTo }));

    fireEvent.click(screen.getByRole("button", { name: "Return to Simulate" }));

    expect(navigateTo).toHaveBeenCalledWith({
      globalMode: "simulate",
      simulateViewMode: "experiments",
      simulateDrawer: { type: "view-experiment", experimentId: experiment.id },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Close window closes it", () => {
    render(editorWith([experimentWindow], [experiment]));

    fireEvent.click(screen.getByRole("button", { name: "Close window" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-window-slot]")).toBeNull();
  });

  test("closes when its experiment is removed", () => {
    const view = render(editorWith([experimentWindow], [experiment]));
    expect(screen.getByRole("dialog", { name: experiment.name })).toBeTruthy();

    view.rerender(editorWith([experimentWindow], []));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-window-slot]")).toBeNull();
  });

  test("opens no window for an experiment that is not there", () => {
    render(editorWith([{ kind: "experiment", experimentId: "none" }], []));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-window-slot]")).toBeNull();
  });
});
