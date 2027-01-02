/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ReactNode, use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SDCPNContext } from "../../../../../../../react/document/sdcpn-context";
import { PetrinautOptimizationContext } from "../../../../../../../react/optimizations/connected-optimizer-context";
import {
  type OptimizationRecord,
  OptimizationsContext,
  type OptimizationsContextValue,
} from "../../../../../../../react/optimizations/context";
import { EditorContext } from "../../../../../../../react/state/editor-context";
import { WindowsEditor } from "../../../../editor-view/editor-windows.test-helpers";
import {
  makeConstrainedSweepExperiment,
  makeExperiment,
  makeParameterSweepExperiment,
  sirSdcpnContextValue,
} from "../experiments-story-fixtures";
import {
  fakeConstrainedStudyInput,
  fakeConstrainedStudyTrials,
  fakeLongStudyInput,
  fakeLongStudyTrials,
  fakeShortStudyInput,
  fakeShortStudyTrials,
  fakeStudyInput,
  fakeStudyTrials,
  makeImportance,
  makeOptimizationInput,
  makeOptimizationRecord,
  makeOptimizationsContextValue,
  makeTrials,
} from "../study-fixtures";
import { frameLayoutSignature } from "./drawer-frame.test-helpers";
import { DEFAULT_METRIC_VIEW_SETTINGS } from "./metric-timeline/view-state";
import { ViewExperimentDrawer } from "./view-experiment-drawer";

import type { ExperimentRecord } from "../../../../../../../react/experiments/context";
import type { OpenWindow } from "../../../../../../../react/state/open-windows";
import type { SweepOptimizer } from "../sweep-optimizer";
import type { PetrinautConnectedOptimization } from "@hashintel/petrinaut-core/optimization";

/** The optimizer the drawer's Parameters card reads; idle unless a test sets it. */
const optimizer = vi.hoisted<{ current: SweepOptimizer | null }>(() => ({
  current: null,
}));

const idleOptimizer: SweepOptimizer = {
  study: null,
  driving: null,
  start: null,
  stop: () => {},
  discard: () => {},
};

// A test that exercises the Stop control alone sets a fake; otherwise the
// real hook reads the host's study through its contexts.
vi.mock("../sweep-optimizer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sweep-optimizer")>();
  return {
    ...actual,
    useSweepOptimizer: (experiment: ExperimentRecord) =>
      optimizer.current ?? actual.useSweepOptimizer(experiment),
  };
});

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  const stubs = await import("../../shared/ds-control-stubs");
  return { ...actual, ...stubs };
});

// The contour surface draws on a canvas jsdom cannot host; the card around
// it is real so its box counts.
vi.mock("./sweep-surface", async () => {
  const chartCard =
    await vi.importActual<typeof import("./chart-card")>("./chart-card");
  return {
    SweepSurface: () => (
      <chartCard.ChartCard
        title="Surface"
        bodyHeight={280}
        footer={<span>X · Y</span>}
        footerHeight={24}
      >
        <div data-testid="sweep-surface" />
      </chartCard.ChartCard>
    ),
  };
});

// uPlot cannot mount in jsdom; the strip's row and fold around the chart are
// real, and so is the history the row describes. The axis edge the chart
// would draw to sits on the stub as a data attribute.
vi.mock("./sweep-objective-strip/objective-history-chart", () => ({
  ObjectiveHistoryChart: ({
    plotHeight,
    xMax,
    emptyLabel,
  }: {
    plotHeight: number;
    xMax: number | undefined;
    emptyLabel: string;
  }) => (
    <div
      data-testid="objective-history"
      style={{ height: plotHeight }}
      data-x-max={xMax}
      data-empty-label={emptyLabel}
    />
  ),
}));

// uPlot cannot mount in jsdom, so the timeline prints what it was handed. The
// card's menu and subtitle come from their own files and stay real.
vi.mock("./metric-timeline/experiment-metric-timeline", () => ({
  ExperimentMetricTimeline: ({
    frames,
    contentEpoch,
    plotHeight,
  }: {
    frames: readonly unknown[];
    contentEpoch: string;
    plotHeight: number;
  }) => (
    <div
      data-testid="metric-timeline"
      data-epoch={contentEpoch}
      data-plot-height={plotHeight}
    >
      {frames.length} frames
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  optimizer.current = null;
});

const drawerElement = (experiment: ExperimentRecord) => (
  <ViewExperimentDrawer onClose={() => {}} experiment={experiment} />
);

const renderDrawer = (experiment: ExperimentRecord) =>
  render(<WindowsEditor>{drawerElement(experiment)}</WindowsEditor>);

const sweep = makeParameterSweepExperiment();

/** A connected optimizer the fake optimizations context never connects. */
const connectedOptimizer: PetrinautConnectedOptimization = {
  kind: "connected",
  connect: () => {
    throw new Error("The test's optimizer is never connected");
  },
};

/** A study started from `experiment`: the shared fake study unless the options say otherwise. */
const sweepStudy = (
  experiment: ExperimentRecord,
  {
    id = "sweep-study",
    status,
    input = fakeStudyInput,
    trials = fakeStudyTrials.trials.slice(0, 4),
    best = { trial: 2, parameters: {}, objective: 650.5 },
    importance = null,
    ...overrides
  }: Pick<OptimizationRecord, "status"> &
    Partial<Omit<OptimizationRecord, "status" | "origin">>,
): OptimizationRecord => ({
  ...makeOptimizationRecord({ input, status, trials, best, importance }),
  id,
  error: status === "error" ? "The optimizer lost its worker" : null,
  origin: { kind: "sweep", experimentId: experiment.id },
  ...overrides,
});

/** The sweep's drawer over the host's study, the one its experiment was created with. */
const renderDrawerWithStudies = (
  experiment: ExperimentRecord,
  study: OptimizationRecord,
  overrides: Partial<OptimizationsContextValue> = {},
) =>
  render(
    <PetrinautOptimizationContext value={connectedOptimizer}>
      <SDCPNContext value={sirSdcpnContextValue}>
        <OptimizationsContext
          value={makeOptimizationsContextValue(study, overrides)}
        >
          <ViewExperimentDrawer onClose={() => {}} experiment={experiment} />
        </OptimizationsContext>
      </SDCPNContext>
    </PetrinautOptimizationContext>,
  );

/** The sweep's drawer with the study it was created with, four steps landed (one pruned), driving or settled. */
const renderDrawerWithStudy = (
  experiment: ExperimentRecord,
  status: "running" | "cancelled",
) =>
  renderDrawerWithStudies(
    experiment,
    sweepStudy(experiment, { status, completedTrials: 3, prunedTrials: 1 }),
  );

/** The sweep in each state a drawer can show it. */
const sweepIn = (status: ExperimentRecord["status"]): ExperimentRecord => ({
  ...sweep,
  status,
  finishedAt: status === "running" ? null : Date.now(),
  error: status === "error" ? "worker crashed" : null,
  progress:
    status === "running"
      ? sweep.progress
      : { ...sweep.progress!, activeRuns: 0, allFinished: true },
});

/** The editor with its windows and their actions replaced, so a test sees what the drawer asks of it. */
const EditorWith = ({
  openWindows = [],
  openWindow = () => {},
  closeWindow = () => {},
  children,
}: {
  openWindows?: readonly OpenWindow[];
  openWindow?: (window: OpenWindow) => void;
  closeWindow?: (key: string) => void;
  children: ReactNode;
}) => (
  <EditorContext
    value={{ ...use(EditorContext), openWindows, openWindow, closeWindow }}
  >
    {children}
  </EditorContext>
);

describe("ViewExperimentDrawer and the experiment's window", () => {
  it("opens the experiment in a window from the panel's header", () => {
    const openWindow = vi.fn();
    render(
      <EditorWith openWindow={openWindow}>{drawerElement(sweep)}</EditorWith>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Open experiment in a window" }),
    );

    expect(openWindow).toHaveBeenCalledWith({
      kind: "experiment",
      experimentId: sweep.id,
    });
  });

  it("shows a placeholder in the panel while the experiment is in a window, and Bring back closes the window", () => {
    const closeWindow = vi.fn();
    render(
      <EditorWith
        openWindows={[{ kind: "experiment", experimentId: sweep.id }]}
        closeWindow={closeWindow}
      >
        {drawerElement(sweep)}
      </EditorWith>,
    );
    const panel = screen.getByRole("region", {
      name: "SIR transmission sweep",
    });

    expect(
      within(panel).getByText("This experiment is open in a window"),
    ).toBeTruthy();
    expect(screen.queryByTestId("metric-timeline")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Open experiment in a window" }),
    ).toBeNull();
    expect(
      panel.querySelector<HTMLElement>("[data-window-origin]")!.dataset
        .windowOrigin,
    ).toBe(`experiment:${sweep.id}`);

    fireEvent.click(within(panel).getByRole("button", { name: "Bring back" }));

    expect(closeWindow).toHaveBeenCalledWith(`experiment:${sweep.id}`);
  });

  it("keeps each card's view and size while the results are in a window", () => {
    renderDrawer(sweep);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Chart options" })[0]!,
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Runs mode" })).getByRole(
        "button",
        { name: "Aggregate" },
      ),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Runs" }), {
      target: { value: "median" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Enlarge" })[0]!);

    fireEvent.click(
      screen.getByRole("button", { name: "Open experiment in a window" }),
    );
    expect(screen.queryByTestId("metric-timeline")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bring back" }));

    expect(screen.getAllByText(/^median over runs/u).length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Shrink", pressed: true }),
    ).toBeTruthy();
  });

  it("marks the panel's results as the place the experiment's window comes out of", () => {
    render(<EditorWith>{drawerElement(sweep)}</EditorWith>);

    expect(
      document.querySelector<HTMLElement>("[data-frame-body]")!.dataset
        .windowOrigin,
    ).toBe(`experiment:${sweep.id}`);
  });

  it("opens a metric card in a window with the view the card has", () => {
    const openWindow = vi.fn();
    render(
      <WindowsEditor>
        <EditorWith openWindow={openWindow}>{drawerElement(sweep)}</EditorWith>
      </WindowsEditor>,
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Chart options" })[0]!,
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Runs mode" })).getByRole(
        "button",
        { name: "Aggregate" },
      ),
    );

    const card = screen
      .getAllByRole("button", { name: "Enlarge" })[0]!
      .closest<HTMLElement>("[data-chart-card]")!;
    fireEvent.click(
      within(card).getByRole("button", {
        name: `Open card in a window: ${sweep.metricSpecs[0]!.label}`,
      }),
    );

    expect(openWindow).toHaveBeenCalledWith({
      kind: "experiment-card",
      experimentId: sweep.id,
      metricId: sweep.metricSpecs[0]!.id,
      view: { ...DEFAULT_METRIC_VIEW_SETTINGS, aggregateRuns: true },
    });
  });

  it("shows a placeholder in the cell of a card that is in a window, with the window's view", () => {
    const closeWindow = vi.fn();
    const key = `experiment-card:${sweep.id}:${sweep.metricSpecs[0]!.id}`;
    const view = render(<EditorWith>{drawerElement(sweep)}</EditorWith>);
    const cards = screen.getAllByTestId("metric-timeline").length;

    view.rerender(
      <EditorWith
        openWindows={[
          {
            kind: "experiment-card",
            experimentId: sweep.id,
            metricId: sweep.metricSpecs[0]!.id,
            view: { ...DEFAULT_METRIC_VIEW_SETTINGS, aggregateRuns: true },
          },
        ]}
        closeWindow={closeWindow}
      >
        {drawerElement(sweep)}
      </EditorWith>,
    );
    const cell = screen
      .getByText("This chart is open in a window")
      .closest<HTMLElement>("[data-chart-card]")!;

    expect(cell.dataset.windowOrigin).toBe(key);
    expect(screen.queryAllByTestId("metric-timeline")).toHaveLength(cards - 1);
    expect(within(cell).queryByRole("button", { name: "Enlarge" })).toBeNull();
    expect(
      within(cell).getByText(/average over runs · value over time/u),
    ).toBeTruthy();

    fireEvent.click(within(cell).getByRole("button", { name: "Bring back" }));
    expect(closeWindow).toHaveBeenCalledWith(key);

    view.rerender(<EditorWith>{drawerElement(sweep)}</EditorWith>);
    expect(screen.getAllByTestId("metric-timeline")).toHaveLength(cards);
  });

  it("offers no window from results that are not in the panel", () => {
    render(
      <ViewExperimentDrawer
        experiment={sweep}
        onClose={() => {}}
        presentation="inline"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Open experiment in a window" }),
    ).toBeNull();
  });
});

describe("ViewExperimentDrawer in the frame", () => {
  it("renders inline results with the same status and no dialog", () => {
    render(
      <ViewExperimentDrawer
        experiment={sweep}
        onClose={() => {}}
        presentation="inline"
      />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByText("CPU")).toBeNull();
  });

  it("keeps configuration in Details and closes it when switching experiments", () => {
    const view = renderDrawer(sweep);
    expect(screen.getByText("SIR transmission sweep")).toBeTruthy();
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByText("Seasonal Flu")).toBeNull();
    expect(screen.queryByText("Sampling limit")).toBeNull();
    expect(screen.queryByText("CPU")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Experiment details" }));

    expect(screen.getByText("Seasonal Flu")).toBeTruthy();
    expect(screen.getByText("Sampling limit")).toBeTruthy();
    expect(screen.getByText("Simulation time")).toBeTruthy();
    expect(screen.getByText("CPU")).toBeTruthy();
    expect(screen.getByText(/The sampling limit applies/u)).toBeTruthy();

    view.rerender(
      drawerElement({
        ...sweep,
        id: "another-experiment",
        scenarioName: "Another scenario",
      }),
    );
    expect(screen.queryByText("Sampling limit")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Experiment details" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("names the panel after its one-line title", () => {
    renderDrawer(sweep);

    expect(
      screen.getByRole("region", {
        name: "SIR transmission sweep",
      }),
    ).toBeTruthy();
  });

  it("keeps the header, the note row and every card at one height across running, complete, cancelled and error", () => {
    const signatures = (
      ["running", "complete", "cancelled", "error"] as const
    ).map((status) => {
      const view = renderDrawer(sweepIn(status));
      const signature = frameLayoutSignature(view.container);
      view.unmount();
      return signature;
    });

    expect(signatures[0]!.header).toBe("false");
    expect(signatures[0]!.note).toBe("20px");
    expect(signatures[0]!.cards.length).toBeGreaterThan(1);
    for (const signature of signatures.slice(1)) {
      expect(signature).toEqual(signatures[0]);
    }
  });

  it("keeps a sweep's constraints folded behind the Parameters card's footer", () => {
    renderDrawer(makeConstrainedSweepExperiment());

    const fold = document.querySelector<HTMLElement>(
      "[data-frame-card-more]",
    )!.parentElement!;
    expect(fold.dataset.open).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Show 2 constraints/ }));

    expect(fold.dataset.open).toBe("true");
    const list = within(fold).getByText("Parameter constraint 1").parentElement!
      .parentElement!;
    expect(list.dataset.constraintList).toBe("true");
    expect(within(list).getByText(/Parameters/)).toBeTruthy();
    expect(within(list).getByText(/^\u200bState$/u)).toBeTruthy();
    expect(within(list).getByText("State constraint 1")).toBeTruthy();
    expect(
      within(list).getByText("scenario.transmission_rate < 0.45"),
    ).toBeTruthy();
    expect(
      within(list).getByText("return state.places.Infected.count <= 900;"),
    ).toBeTruthy();
    expect(
      within(list).getByText("pass threshold 90% (alpha 0.1)"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Hide constraints/ }),
    ).toBeTruthy();
    // Nothing else of the frame knows about the constraints before a study.
    expect(screen.queryByText("Steps clear")).toBeNull();
  });

  it("opens the next experiment's constraints folded when the drawer swaps records in place", () => {
    const constrained = makeConstrainedSweepExperiment();
    const view = renderDrawer(constrained);
    fireEvent.click(screen.getByRole("button", { name: /Show 2 constraints/ }));
    expect(
      screen.getByRole("button", { name: /Hide constraints/ }),
    ).toBeTruthy();

    view.rerender(
      <ViewExperimentDrawer
        onClose={() => {}}
        experiment={{ ...constrained, id: `${constrained.id}-next` }}
      />,
    );

    expect(
      screen
        .getByRole("button", { name: /Show 2 constraints/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("shows the error in the reserved note row without adding a row", () => {
    renderDrawer(sweepIn("error"));

    const note = document.querySelector<HTMLElement>("[data-frame-note]")!;
    expect(note.textContent).toBe("worker crashed");
    expect(note.dataset.tone).toBe("error");
    expect(note.style.height).toBe("20px");
  });

  it("leaves a metric card's height alone when its aggregation changes", () => {
    const view = renderDrawer(sweep);
    const before = frameLayoutSignature(view.container);

    fireEvent.click(
      screen.getAllByRole("button", { name: "Chart options" })[0]!,
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Runs mode" })).getByRole(
        "button",
        { name: "Aggregate" },
      ),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Runs" }), {
      target: { value: "median" },
    });

    expect(screen.getAllByText(/^median over runs/u).length).toBeGreaterThan(0);
    expect(frameLayoutSignature(view.container)).toEqual(before);
  });

  it("enlarges one metric card to the full row at twice the height and leaves the others alone", () => {
    const view = renderDrawer(sweep);
    const before = frameLayoutSignature(view.container);
    const metricCards = before.cards.filter(([, height]) => height === "220px");
    expect(metricCards.length).toBeGreaterThan(0);
    expect(before.cards.length).toBeGreaterThan(metricCards.length);

    const enlarge = screen.getAllByRole("button", { name: "Enlarge" })[0]!;
    expect(enlarge.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(enlarge);

    // Two 307px rows and the 16px gap between them, less the card's chrome.
    const after = frameLayoutSignature(view.container);
    const [enlarged, ...rest] = after.cards.filter(
      ([title]) => title === metricCards[0]![0],
    );
    expect(enlarged![1]).toBe("543px");
    expect(rest).toEqual([]);
    expect(
      screen.getAllByTestId("metric-timeline")[0]!.dataset.plotHeight,
    ).toBe("543");
    expect(
      screen.getByRole("button", { name: "Shrink", pressed: true }),
    ).toBeTruthy();
    expect(after.cards.filter(([title]) => title !== enlarged![0])).toEqual(
      before.cards.filter(([title]) => title !== enlarged![0]),
    );
    expect(after.gridRows).toEqual(before.gridRows);

    fireEvent.click(screen.getByRole("button", { name: "Shrink" }));

    expect(frameLayoutSignature(view.container)).toEqual(before);
    expect(screen.queryByRole("button", { name: "Shrink" })).toBeNull();
  });

  it("reads Optimizing from the study driving the sweep, with Stop on the Parameters card and Cancel in the footer", () => {
    renderDrawerWithStudy({ ...sweep, status: "idle" }, "running");

    expect(screen.getByText("Optimizing")).toBeTruthy();
    expect(screen.queryByText("Ready")).toBeNull();
    // The ds Button seats a zero-width space before its icon's label.
    expect(
      screen.getByRole("button", { name: /Stop$/u }).dataset.sweepOptimizing,
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /Optimize$/u })).toBeNull();
    expect(screen.getByRole("button", { name: /Cancel$/u })).toBeTruthy();
    expect(screen.getByText(/^Testing step 5/u)).toBeTruthy();
    expect(
      screen
        .getAllByRole("slider")
        .every((slider) => slider.getAttribute("aria-disabled") === "true"),
    ).toBe(true);
  });

  it("keeps the settled outcome and offers another optimizer start", () => {
    renderDrawerWithStudy(
      {
        ...sweep,
        status: "idle",
        sweep: { ...sweep.sweep!, computing: false },
      },
      "cancelled",
    );

    expect(screen.getByText("Ready")).toBeTruthy();
    expect(document.querySelector("[data-sweep-optimizing]")).toBeNull();
    expect(screen.getByRole("button", { name: /Optimize$/u })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Stop$/u })).toBeNull();
    expect(
      screen
        .getAllByRole("slider")
        .some((slider) => slider.getAttribute("aria-disabled") === "true"),
    ).toBe(false);
    expect(screen.getByText("Optimization stopped")).toBeTruthy();
    expect(document.querySelector("[data-study-header]")).toBeNull();
  });

  it("shows no objective strip for a sweep created without a study", () => {
    renderDrawer(sweep);

    expect(document.querySelector("[data-sweep-objective]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Optimizer/u })).toBeNull();
  });

  it("reads the strip's row as 0 steps, without a metric, when the sweep's only study failed before its first step", () => {
    renderDrawerWithStudies(
      { ...sweep, status: "idle" },
      sweepStudy(sweep, {
        status: "error",
        trials: [],
        best: null,
        completedTrials: 0,
        prunedTrials: 0,
      }),
    );

    const row = screen.getByRole("button", { name: /^Optimizer/u });
    expect(row.textContent).toMatch(/Optimizer0 steps$/u);
    // Nothing is coming: the fold says so instead of waiting for a step.
    expect(screen.getByTestId("objective-history").dataset.emptyLabel).toBe(
      "No steps run",
    );
    expect(screen.getByText("No best result found")).toBeTruthy();
  });

  it("waits for the first step in the strip's fold while the driving study has drawn none yet", () => {
    renderDrawerWithStudies(
      { ...sweep, status: "idle" },
      sweepStudy(sweep, {
        status: "running",
        trials: [],
        best: null,
        completedTrials: 0,
        prunedTrials: 0,
      }),
    );

    expect(screen.getByTestId("objective-history").dataset.emptyLabel).toBe(
      "Waiting for the first step",
    );
    expect(screen.getByText("Waiting for the first result")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View best" })).toBeNull();
  });

  it("draws the study's objective under the sliders while it drives the sweep and once it settles, at one layout", () => {
    const signatures = (["running", "cancelled"] as const).map((status) => {
      const view = renderDrawerWithStudy({ ...sweep, status: "idle" }, status);
      const row = screen.getByRole("button", { name: /^Optimizer/u });
      expect(row.textContent).toMatch(/ · 4 steps · best 650\.500$/u);
      expect(row.getAttribute("aria-expanded")).toBe("true");
      expect(document.querySelector("[data-sweep-objective]")).toBeTruthy();
      expect(screen.getByTestId("objective-history").style.height).toBe(
        "120px",
      );
      // The dot is there either way; it only breathes while driving.
      expect(
        row.querySelector("[data-driving]")?.getAttribute("data-driving"),
      ).toBe(String(status === "running"));
      const signature = frameLayoutSignature(view.container);
      view.unmount();
      return signature;
    });

    expect(signatures[1]).toEqual(signatures[0]);
  });

  it("folds the objective chart away from its row and brings it back, the chart staying mounted", () => {
    renderDrawerWithStudy(
      {
        ...sweep,
        status: "idle",
        sweep: { ...sweep.sweep!, computing: false },
      },
      "cancelled",
    );
    const row = screen.getByRole("button", { name: /^Optimizer/u });
    const clip = document.querySelector<HTMLElement>("[data-sweep-objective]")!;
    expect(row.getAttribute("aria-controls")).toBe(clip.id);
    expect(clip.hasAttribute("inert")).toBe(false);

    fireEvent.click(row);

    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(clip.hasAttribute("inert")).toBe(true);
    expect(screen.getByTestId("objective-history")).toBeTruthy();

    fireEvent.click(row);

    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(clip.hasAttribute("inert")).toBe(false);
  });

  it("shows a plain experiment's metric cards alone, with no parameters and no surface", () => {
    renderDrawer(
      makeExperiment(1, {
        metricSpecs: sweep.metricSpecs,
        metricFrames: sweep.metricFrames,
      }),
    );

    expect(screen.queryByText("Parameters")).toBeNull();
    expect(screen.queryByTestId("sweep-surface")).toBeNull();
    expect(screen.queryByText("Selection")).toBeNull();
    expect(screen.getByText("Completed runs")).toBeTruthy();
    expect(screen.queryByText("Elapsed time")).toBeNull();
    expect(screen.getAllByTestId("metric-timeline").length).toBe(
      sweep.metricSpecs.length,
    );
  });
});

describe("best parameters", () => {
  const best = {
    trial: 2,
    objective: 650.5,
    parameters: { transmission_rate: 0.356, recovery_days: 10 },
  };

  it.each(["complete", "cancelled", "error"] as const)(
    "keeps best values after a %s search while the selection is elsewhere",
    (status) => {
      renderDrawerWithStudies(sweep, sweepStudy(sweep, { status, best }));
      const panel = within(
        screen.getByRole("region", { name: "Best parameters" }),
      );
      expect(panel.getByText("Best found")).toBeTruthy();
      expect(panel.getByText("650.500 · Step 3")).toBeTruthy();
      expect(panel.getByText("Transmission rate")).toBeTruthy();
      expect(panel.getByText("0.356")).toBeTruthy();
      expect(panel.getByText("Recovery days")).toBeTruthy();
      expect(panel.getByText("10")).toBeTruthy();
      expect(
        (panel.getByRole("button", { name: "View best" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    },
  );

  it("shows best so far without letting navigation interrupt the optimizer", () => {
    renderDrawerWithStudies(
      sweep,
      sweepStudy(sweep, { status: "running", best }),
    );
    expect(screen.getByText("Best so far")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "View best" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows the tested slider values when optimizer suggestions fall between positions", () => {
    renderDrawerWithStudies(
      {
        ...sweep,
        parameterAxes: sweep.parameterAxes.map((axis) =>
          axis.identifier === "recovery_days"
            ? { ...axis, max: 202, stepCount: 50 }
            : axis,
        ),
      },
      sweepStudy(sweep, {
        status: "complete",
        best: {
          ...best,
          parameters: { transmission_rate: 0.359, recovery_days: 99 },
        },
      }),
    );
    const panel = within(
      screen.getByRole("region", { name: "Best parameters" }),
    );
    expect(panel.getByText("0.356")).toBeTruthy();
    expect(panel.getByText("98")).toBeTruthy();
    expect(panel.queryByText("0.359")).toBeNull();
    expect(panel.queryByText("99")).toBeNull();
  });

  it.each([
    {
      status: "complete" as const,
      selectionKey: "transmission_rate=32|recovery_days=8",
      label: "Viewing best",
      disabled: true,
    },
    {
      status: "complete" as const,
      selectionKey: "transmission_rate=32|recovery_days=9",
      label: "View best",
      disabled: false,
    },
    {
      status: "complete" as const,
      selectionKey: "transmission_rate=31..33|recovery_days=8",
      label: "View best",
      disabled: false,
    },
    {
      status: "running" as const,
      selectionKey: "transmission_rate=32|recovery_days=8",
      label: "View best",
      disabled: true,
    },
  ])(
    "shows $label for $selectionKey during a $status search",
    ({ status, selectionKey, label, disabled }) => {
      renderDrawerWithStudies(
        { ...sweep, sweep: { ...sweep.sweep!, selectionKey } },
        sweepStudy(sweep, { status, best }),
      );
      const panel = within(
        screen.getByRole("region", { name: "Best parameters" }),
      );
      expect(
        (panel.getByRole("button", { name: label }) as HTMLButtonElement)
          .disabled,
      ).toBe(disabled);
    },
  );
});

describe("the Stop control", () => {
  /** A study driving the sweep, three steps landed and one pruned. */
  const drivingStudy = sweepStudy(sweep, {
    id: "study",
    status: "running",
    completedTrials: 3,
    prunedTrials: 1,
  });

  it("stops the driving study from the Parameters card", () => {
    const stop = vi.fn();
    optimizer.current = {
      ...idleOptimizer,
      study: drivingStudy,
      driving: { step: 5, total: 30 },
      stop,
    };
    renderDrawer(sweep);

    fireEvent.click(screen.getByRole("button", { name: /Stop$/u }));

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("reads the host's study for the experiment, pins the strip's axis to its steps and stops it through the optimizations context", () => {
    const cancelOptimization = vi.fn();
    const experiment = { ...sweep, status: "idle" as const };
    renderDrawerWithStudies(
      experiment,
      sweepStudy(experiment, {
        id: "study-2",
        status: "running",
        trials: fakeStudyTrials.trials.slice(0, 3),
        completedTrials: 3,
        prunedTrials: 0,
        best: { trial: 1, parameters: {}, objective: 700.25 },
      }),
      { cancelOptimization },
    );

    const row = screen.getByRole("button", { name: /^Optimizer/u });
    expect(row.textContent).toMatch(/ · 3 steps · best 700\.250$/u);
    expect(screen.getByTestId("objective-history").dataset.xMax).toBe("30");
    expect(screen.getByText(/^Testing step 4/u)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Stop$/u }));

    expect(cancelOptimization).toHaveBeenCalledTimes(1);
    expect(cancelOptimization).toHaveBeenCalledWith("study-2");
  });
});

describe("ViewExperimentDrawer with a study", () => {
  const idleSweep: ExperimentRecord = { ...sweep, status: "idle" };

  it("shows nothing of a study for a sweep created without one", () => {
    renderDrawer(idleSweep);

    expect(document.querySelector("[data-study-header]")).toBeNull();
    expect(screen.queryByText("Steps")).toBeNull();
    expect(screen.queryByText("Sensitivity analysis")).toBeNull();
    expect(document.querySelector("[data-steps-table]")).toBeNull();
  });

  it("shows optimization progress in the header and keeps the detailed study summary in Details", () => {
    renderDrawerWithStudy(idleSweep, "running");

    expect(document.querySelector("[data-study-header]")).toBeNull();
    expect(screen.getByText("Optimization steps")).toBeTruthy();
    expect(screen.getByText("4 / 30 steps")).toBeTruthy();
    expect(screen.queryByText("Best step so far")).toBeNull();
    expect(screen.getByText("Sensitivity analysis")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(5);
    expect(screen.getByTitle("Best step")).toBeTruthy();
    // Every card, tile and study alike, is one row of the grid.
    const cards = frameLayoutSignature(document).cards;
    expect(cards.map(([title]) => title)).toEqual([
      "Parameters",
      "Surface",
      "Infected",
      "Sensitivity analysis",
    ]);
    expect(cards.at(-1)![1]).toBe("220px");
    fireEvent.click(screen.getByRole("button", { name: "Experiment details" }));
    expect(document.querySelector("[data-study-header]")?.textContent).toMatch(
      /^Step 5 of 30 · best step so far: step 3/u,
    );
  });
});

describe("ViewExperimentDrawer with a constrained study", () => {
  const constrainedSweep: ExperimentRecord = {
    ...makeConstrainedSweepExperiment(),
    status: "idle",
  };
  const settled = sweepStudy(constrainedSweep, {
    status: "complete",
    input: fakeConstrainedStudyInput,
    trials: fakeConstrainedStudyTrials.trials,
    best: fakeConstrainedStudyTrials.best,
  });

  it("adds the Constraints card with the steps clear, the latest step's verdict and one bar per state constraint", () => {
    renderDrawerWithStudies(constrainedSweep, settled);

    const card = screen
      .getByText("Constraints")
      .closest<HTMLElement>("[data-chart-card]")!;
    expect(card.textContent).toContain("pass threshold 95% (alpha 0.05)");
    expect(card.textContent).toMatch(
      /\d+ \/ \d+ · \d+%steps clear across the study/u,
    );
    expect(card.textContent).toMatch(/infeasible draws?/u);
    expect(card.textContent).toMatch(/Step 30: (clear|limited|infeasible)/u);
    expect(card.querySelectorAll("[data-constraint-row]")).toHaveLength(1);
    expect(card.textContent).toContain("Finished goods under 500");
    expect(card.textContent).toContain(
      "1 parameter constraint is checked before each step runs.",
    );
    expect(card.querySelector("[data-chart-card-body]")).toHaveProperty(
      "style.height",
      "220px",
    );
  });

  it("keeps constraint totals in Details and pass counts in the steps table", () => {
    renderDrawerWithStudies(constrainedSweep, settled);

    expect(screen.queryByText("Steps clear")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Experiment details" }));
    expect(screen.getByText("Steps clear")).toBeTruthy();
    expect(screen.getByText("Runs passed")).toBeTruthy();
    expect(screen.getAllByText(/^\d+ \/ 60 · \d+%$/u).length).toBeGreaterThan(
      0,
    );
    const infeasible = screen.getAllByTitle(/^Infeasible: /u);
    expect(infeasible.length).toBeGreaterThan(0);
    expect(infeasible[0]?.getAttribute("data-state")).toBe("infeasible");
    expect(infeasible[0]?.getAttribute("title")).toBe(
      "Infeasible: Production rate under 320",
    );
  });

  it("shows none of it for a study without constraints", () => {
    renderDrawerWithStudies(
      { ...sweep, status: "idle" },
      sweepStudy(sweep, {
        status: "complete",
        trials: fakeStudyTrials.trials,
        best: fakeStudyTrials.best,
      }),
    );

    expect(screen.queryByText("Constraints")).toBeNull();
    expect(screen.queryByText("Steps clear")).toBeNull();
    expect(screen.queryByText("Runs passed")).toBeNull();
    expect(screen.getByText("Sensitivity analysis")).toBeTruthy();
  });
});

describe("ViewExperimentDrawer's Sensitivity analysis card", () => {
  const idleSweep: ExperimentRecord = { ...sweep, status: "idle" };

  const importanceCard = () =>
    screen
      .getByText("Sensitivity analysis")
      .closest<HTMLElement>("[data-chart-card]")!;

  it("lists the optimized parameters in binding order with a bar each above the floor, the count in the subtitle and a Correlation column", () => {
    renderDrawerWithStudies(
      idleSweep,
      sweepStudy(idleSweep, {
        status: "complete",
        input: fakeLongStudyInput,
        trials: fakeLongStudyTrials.trials,
        best: fakeLongStudyTrials.best,
        importance: makeImportance(
          fakeLongStudyInput,
          fakeLongStudyTrials.trials,
        ),
      }),
    );

    const card = importanceCard();
    expect(card.getAttribute("data-tone")).toBe("default");
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toMatch(/^Based on \d+ completed steps/u);
    expect(card.textContent).not.toContain("floor");
    const rows = card.querySelectorAll<HTMLElement>("[data-importance-row]");
    expect([...rows].map((row) => row.dataset.importanceRow)).toEqual([
      "production_rate",
      "selling_price",
      "marketing_spend",
    ]);
    const widths = [
      ...card.querySelectorAll<HTMLElement>("[data-importance-bar]"),
    ].map((bar) => Number.parseFloat(bar.style.width));
    expect(widths[0]).toBe(100);
    expect(widths.every((width) => width > 0)).toBe(true);
    expect(card.textContent).toContain("Correlation");
    expect(card.textContent).toMatch(/[+−]\d\.\d\d/u);
  });

  it("mutes the card and fades the bars below the floor, and says so in the subtitle", () => {
    renderDrawerWithStudies(
      idleSweep,
      sweepStudy(idleSweep, {
        status: "complete",
        input: fakeShortStudyInput,
        trials: fakeShortStudyTrials.trials,
        best: fakeShortStudyTrials.best,
        importance: makeImportance(
          fakeShortStudyInput,
          fakeShortStudyTrials.trials,
        ),
      }),
    );

    const card = importanceCard();
    expect(card.getAttribute("data-tone")).toBe("muted");
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toContain("Preliminary");
    expect(
      card
        .querySelector("[data-importance-panel]")
        ?.getAttribute("data-below-floor"),
    ).toBe("true");
    // Faded bars do not set the scale: the largest bar is its raw share, not full width.
    const widths = [
      ...card.querySelectorAll<HTMLElement>("[data-importance-bar]"),
    ].map((bar) => Number.parseFloat(bar.style.width));
    expect(Math.max(...widths)).toBeLessThan(100);
  });

  it("shows dashed rows and the correlations while no estimate has arrived", () => {
    renderDrawerWithStudies(
      idleSweep,
      sweepStudy(idleSweep, {
        status: "running",
        input: fakeShortStudyInput,
        trials: fakeShortStudyTrials.trials,
        best: fakeShortStudyTrials.best,
      }),
    );

    const card = importanceCard();
    const rows = card.querySelectorAll<HTMLElement>("[data-importance-row]");
    expect(rows).toHaveLength(2);
    expect([...rows].every((row) => row.dataset.estimated === "false")).toBe(
      true,
    );
    expect(card.textContent).toMatch(/[+−]\d\.\d\d/u);
  });

  it("tells a one-parameter study that PED-ANOVA ranks two or more parameters, unmuted, with the correlation column", () => {
    const singleParameterInput = makeOptimizationInput({
      production_rate: {
        kind: "optimize",
        domain: {
          kind: "continuous",
          minimum: 50,
          maximum: 400,
          scale: "linear",
        },
      },
    });
    const singleParameter = makeTrials(singleParameterInput, 30);
    renderDrawerWithStudies(
      idleSweep,
      sweepStudy(idleSweep, {
        status: "complete",
        input: singleParameterInput,
        trials: singleParameter.trials,
        best: singleParameter.best,
      }),
    );

    const card = importanceCard();
    expect(card.getAttribute("data-tone")).toBe("default");
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toMatch(/^Correlation only · one parameter$/u);
    expect(card.textContent).not.toContain("floor");
    expect(card.querySelectorAll("[data-importance-row]")).toHaveLength(1);
    expect(card.textContent).toMatch(/[+−]\d\.\d\d/u);
  });
});

describe("ViewExperimentDrawer holds every box still across a study's states", () => {
  const constrainedSweep: ExperimentRecord = {
    ...makeConstrainedSweepExperiment(),
    status: "idle",
  };
  const studyIn = (status: OptimizationRecord["status"]): OptimizationRecord =>
    sweepStudy(constrainedSweep, {
      status,
      input: fakeConstrainedStudyInput,
      trials: fakeConstrainedStudyTrials.trials.slice(0, 4),
      best: fakeConstrainedStudyTrials.best,
    });

  it("gives the header, the note row, every card and the steps table one height while running, stopped and failed", () => {
    const signatures = (["running", "cancelled", "error"] as const).map(
      (status) => {
        const view = renderDrawerWithStudies(constrainedSweep, studyIn(status));
        const signature = frameLayoutSignature(view.container);
        view.unmount();
        return signature;
      },
    );

    expect(signatures[0]!.header).toBe("false");
    expect(signatures[0]!.note).toBe("20px");
    expect(signatures[0]!.steps).toBe("320px");
    expect(signatures[0]!.cards.map(([title]) => title)).toEqual([
      "Parameters",
      "Surface",
      "Infected",
      "Constraints",
      "Sensitivity analysis",
    ]);
    for (const signature of signatures.slice(1)) {
      expect(signature).toEqual(signatures[0]);
    }
  });

  it("puts a failed study's error in the reserved note row", () => {
    renderDrawerWithStudies(constrainedSweep, studyIn("error"));

    const note = document.querySelector<HTMLElement>("[data-frame-note]")!;
    expect(note.textContent).toBe("The optimizer lost its worker");
    expect(note.dataset.tone).toBe("error");
    expect(note.style.height).toBe("20px");
  });
});
