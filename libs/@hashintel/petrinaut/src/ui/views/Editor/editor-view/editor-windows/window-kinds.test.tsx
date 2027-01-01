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
import {
  type EditorContextValue,
  useEditorActions,
} from "../../../../../react/state/editor-context";
import { createObjectViewRegistry } from "../../../../object-views/object-view-registry";
import { ObjectViewsContext } from "../../../../object-views/use-object-view";
import { makeExperiment } from "../../panels/SimulateView/experiments/experiments-story-fixtures";
import { DEFAULT_METRIC_VIEW_SETTINGS } from "../../panels/SimulateView/experiments/results/metric-timeline/view-state";
import { EditorWindows } from "../editor-windows";
import { WindowsEditor } from "../editor-windows.test-helpers";
import { windowKinds } from "./window-kinds";

import type {
  OpenWindow,
  OpenWindowOf,
} from "../../../../../react/state/open-windows";

// uPlot cannot mount in jsdom, so the timeline prints what it was handed.
vi.mock(
  "../../panels/SimulateView/experiments/results/metric-timeline/experiment-metric-timeline",
  () => ({
    ExperimentMetricTimeline: ({
      frames,
      plotHeight,
    }: {
      frames: readonly unknown[];
      plotHeight: number | "fill";
    }) => (
      <div data-testid="metric-timeline" data-plot-height={plotHeight}>
        {frames.length} frames
      </div>
    ),
  }),
);

// The chart options float in a popover jsdom cannot lay out; the stand-ins
// render them in place.
vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  const stubs =
    await import("../../panels/SimulateView/shared/ds-control-stubs");
  return { ...actual, ...stubs };
});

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

const experimentWindow: OpenWindow = {
  kind: "experiment",
  experimentId: experiment.id,
};

/** Opens the experiment's window again, as the panel's button does. */
const OpenResults = () => {
  const { openWindow } = useEditorActions();
  return (
    <button type="button" onClick={() => openWindow(experimentWindow)}>
      Open results
    </button>
  );
};

const editorWith = (
  windows: readonly OpenWindow[],
  experiments: readonly ExperimentRecord[],
  overrides?: Partial<EditorContextValue>,
) => (
  <Experiments experiments={experiments}>
    <WindowsEditor initial={windows} overrides={overrides}>
      <EditorWindows kinds={windowKinds} />
      <OpenResults />
    </WindowsEditor>
  </Experiments>
);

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

const cardWindow: OpenWindowOf<"experiment-card"> = {
  kind: "experiment-card",
  experimentId: experiment.id,
  metricId: "infected",
  view: {
    ...DEFAULT_METRIC_VIEW_SETTINGS,
    aggregateRuns: true,
    runAggregation: "median",
  },
};

const cardLabel = `Infected of ${experiment.name}`;

describe("a metric card's window", () => {
  test("registers the chart as a view of the metric of the net it measures, as the results do", () => {
    const measuring = makeExperiment(1, {
      metricSpecs: [
        {
          kind: "expression",
          id: "infected",
          modelMetricId: "infected-share",
          label: "Infected",
          code: "return 1;",
        },
        {
          kind: "expression",
          id: "written-here",
          label: "Mine",
          code: "return 2;",
        },
      ],
    });
    const objectViews = createObjectViewRegistry();
    render(
      <ObjectViewsContext value={objectViews}>
        {editorWith([experimentWindow, cardWindow], [measuring])}
      </ObjectViewsContext>,
    );

    const views = objectViews.elementsOf({
      type: "metric",
      id: "infected-share",
    });
    expect(
      views.map((element) =>
        element.closest("[role=dialog]")?.getAttribute("aria-label"),
      ),
    ).toEqual([measuring.name, `Infected of ${measuring.name}`]);
    expect(
      objectViews.elementsOf({ type: "metric", id: "written-here" }),
    ).toEqual([]);
  });

  test("shows the one metric, named with its experiment, and its plot fills the window", () => {
    render(editorWith([cardWindow], [experiment]));
    const window = screen.getByRole("dialog", { name: cardLabel });

    expect(within(window).getByText("Infected")).toBeTruthy();
    expect(within(window).queryByText("Recovered")).toBeNull();
    const plots = within(window).getAllByTestId("metric-timeline");
    expect(plots).toHaveLength(1);
    expect(plots[0]!.dataset.plotHeight).toBe("fill");
  });

  test("draws the view of its entry, and a change of the chart options changes the entry", () => {
    render(editorWith([cardWindow], [experiment]));
    const window = screen.getByRole("dialog", { name: cardLabel });
    expect(
      within(window).getByText(
        `${experiment.name} · median over runs · value over time`,
      ),
    ).toBeTruthy();

    fireEvent.click(
      within(window).getByRole("button", { name: "Chart options" }),
    );
    fireEvent.change(within(window).getByRole("combobox", { name: "Runs" }), {
      target: { value: "max" },
    });

    expect(
      within(window).getByText(
        `${experiment.name} · maximum over runs · value over time`,
      ),
    ).toBeTruthy();
  });

  test("moves by its title bar, which holds the chart options, Return to Simulate and Close", () => {
    render(editorWith([cardWindow], [experiment]));
    const bar = screen
      .getByRole("dialog", { name: cardLabel })
      .querySelector<HTMLElement>("[data-window-bar]")!;

    expect(within(bar).getByText("Infected")).toBeTruthy();
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Chart options", "Return to Simulate", "Close window"]);
  });

  test("Return to Simulate shows its experiment in Simulate and closes the window", () => {
    const navigateTo = vi.fn();
    render(editorWith([cardWindow], [experiment], { navigateTo }));

    fireEvent.click(screen.getByRole("button", { name: "Return to Simulate" }));

    expect(navigateTo).toHaveBeenCalledWith({
      globalMode: "simulate",
      simulateViewMode: "experiments",
      simulateDrawer: { type: "view-experiment", experimentId: experiment.id },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test.each(["Return to experiment", "Close window"])(
    "%s puts the card back in its experiment's window, and the editor stays where it is",
    (action) => {
      const navigateTo = vi.fn();
      render(
        editorWith([experimentWindow, cardWindow], [experiment], {
          navigateTo,
        }),
      );
      const card = screen.getByRole("dialog", { name: cardLabel });
      expect(
        within(card).queryByRole("button", { name: "Return to Simulate" }),
      ).toBeNull();

      fireEvent.click(within(card).getByRole("button", { name: action }));

      expect(navigateTo).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog", { name: cardLabel })).toBeNull();
      const results = screen.getByRole("dialog", { name: experiment.name });
      expect(within(results).getAllByTestId("metric-timeline")).toHaveLength(2);
    },
  );

  test("shows a placeholder in the card's cell of its experiment's window, and Bring back closes it", () => {
    render(editorWith([experimentWindow, cardWindow], [experiment]));
    const results = screen.getByRole("dialog", { name: experiment.name });
    const cell = within(results)
      .getByText("This chart is open in a window")
      .closest<HTMLElement>("[data-chart-card]")!;

    expect(cell.dataset.windowOrigin).toBe(
      `experiment-card:${experiment.id}:infected`,
    );
    expect(within(cell).queryByTestId("metric-timeline")).toBeNull();
    expect(within(results).getAllByTestId("metric-timeline")).toHaveLength(1);
    expect(
      within(cell).getByText(/median over runs · value over time/u),
    ).toBeTruthy();

    fireEvent.click(within(cell).getByRole("button", { name: "Bring back" }));

    expect(screen.queryByRole("dialog", { name: cardLabel })).toBeNull();
    expect(within(results).getAllByTestId("metric-timeline")).toHaveLength(2);
  });

  test("the card takes back the view its window had", () => {
    render(editorWith([experimentWindow, cardWindow], [experiment]));
    const window = screen.getByRole("dialog", { name: cardLabel });
    fireEvent.click(
      within(window).getByRole("button", { name: "Chart options" }),
    );
    fireEvent.change(within(window).getByRole("combobox", { name: "Runs" }), {
      target: { value: "max" },
    });

    fireEvent.click(
      within(window).getByRole("button", { name: "Close window" }),
    );

    const results = screen.getByRole("dialog", { name: experiment.name });
    expect(
      within(results).getByText("maximum over runs · value over time"),
    ).toBeTruthy();
  });

  test("the card takes back the view its window had when nothing showed the card as the window closed", () => {
    render(editorWith([cardWindow, experimentWindow], [experiment]));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: experiment.name })).getByRole(
        "button",
        { name: "Close window" },
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open results" }));

    expect(
      within(screen.getByRole("dialog", { name: experiment.name })).getByText(
        "median over runs · value over time",
      ),
    ).toBeTruthy();
  });

  test("opens beside its experiment's window, each a window of its own", () => {
    render(editorWith([experimentWindow, cardWindow], [experiment]));

    expect(screen.getByRole("dialog", { name: experiment.name })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: cardLabel })).toBeTruthy();
  });

  test("closes when its experiment is removed", () => {
    const view = render(editorWith([cardWindow], [experiment]));
    expect(screen.getByRole("dialog", { name: cardLabel })).toBeTruthy();

    view.rerender(editorWith([cardWindow], []));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-window-slot]")).toBeNull();
  });

  test("opens no window for a metric the experiment does not have", () => {
    render(editorWith([{ ...cardWindow, metricId: "none" }], [experiment]));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-window-slot]")).toBeNull();
  });
});
