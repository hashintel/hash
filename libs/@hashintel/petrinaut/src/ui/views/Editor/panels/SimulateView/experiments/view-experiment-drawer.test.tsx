/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { constraintLabel, type Scenario } from "@hashintel/petrinaut-core";

import { PetrinautOptimizationContext } from "../../../../../../react/optimization-context";
import {
  type OptimizationRecord,
  OptimizationsContext,
  type OptimizationsContextValue,
} from "../../../../../../react/optimizations/context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { frameLayoutSignature } from "../shared/drawer-frame.test-helpers";
import {
  makeConstrainedSweepExperiment,
  makeExperiment,
  makeParameterSweepExperiment,
  sirSdcpnContextValue,
} from "./experiments-story-fixtures";
import {
  fakeConstrainedStudyInput,
  fakeConstrainedStudyTrials,
  fakeLongStudyInput,
  fakeLongStudyTrials,
  fakeShortStudyInput,
  fakeShortStudyTrials,
  fakeStudyConstraints,
  fakeStudyInput,
  fakeStudyTrials,
  makeImportance,
  makeOptimizationRecord,
  makeOptimizationsContextValue,
} from "./study-fixtures";
import { ViewExperimentDrawer } from "./view-experiment-drawer";

import type { ExperimentRecord } from "../../../../../../react/experiments/context";
import type { SweepOptimizer } from "./sweep-optimizer";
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

// Saving the best trial as a scenario needs the mutations of a Petrinaut
// instance; the test records the calls instead.
const mutations = vi.hoisted(() => ({
  addScenario: vi.fn(),
}));
vi.mock("../../../../../../react/hooks/use-petrinaut-mutations", () => ({
  usePetrinautMutations: () => mutations,
}));

// A test that exercises the Stop control alone sets a fake; otherwise the
// real hook reads the host's study through its contexts.
vi.mock("./sweep-optimizer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sweep-optimizer")>();
  return {
    ...actual,
    useSweepOptimizer: (experiment: ExperimentRecord) =>
      optimizer.current ?? actual.useSweepOptimizer(experiment),
  };
});

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  const { Drawer } = await import("../shared/ds-drawer-stub");
  const stubs = await import("../shared/ds-control-stubs");
  return { ...actual, ...stubs, Drawer };
});

// The contour surface draws on a canvas jsdom cannot host; the card around
// it is real so its box counts.
vi.mock("./sweep-surface", async () => {
  const chartCard = await vi.importActual<
    typeof import("../shared/chart-card")
  >("../shared/chart-card");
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
vi.mock("../shared/objective-history-chart", () => ({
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

// uPlot cannot mount in jsdom; the card's legend, picker and table are real.
vi.mock("./experiment-results/constraint-margin-chart", () => ({
  ConstraintMarginChart: ({
    plotHeight,
    series,
  }: {
    plotHeight: number;
    series: { constraintId: string; margins: (number | null)[] } | null;
  }) => (
    <div
      data-testid="constraint-margins"
      style={{ height: plotHeight }}
      data-series={series?.constraintId ?? ""}
      data-margins={(series?.margins ?? [])
        .map((value) => value ?? "")
        .join(",")}
    />
  ),
}));

vi.mock("./experiment-results/constraint-pass-rate-chart", () => ({
  ConstraintPassRateChart: ({
    plotHeight,
    lines,
    thresholdPercent,
  }: {
    plotHeight: number;
    lines: readonly { constraintId: string }[];
    thresholdPercent: number;
  }) => (
    <div
      data-testid="constraint-pass-rate"
      style={{ height: plotHeight }}
      data-lines={lines.map((line) => line.constraintId).join(",")}
      data-threshold={thresholdPercent}
    />
  ),
}));

// uPlot cannot mount in jsdom; the menu and the subtitle are real.
vi.mock("./experiment-metric-timeline", () =>
  import("../shared/metric-timeline-test-stubs").then((stubs) =>
    stubs.mockExperimentMetricTimelineModule(),
  ),
);

// The navigator's Ark sliders measure themselves with a ResizeObserver jsdom
// lacks; nothing here depends on a measurement.
class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ObserverStub as unknown as typeof ResizeObserver;

afterEach(() => {
  cleanup();
  optimizer.current = null;
});

const drawerElement = (experiment: ExperimentRecord) => (
  <ViewExperimentDrawer open onClose={() => {}} experiment={experiment} />
);

const renderDrawer = (experiment: ExperimentRecord) =>
  render(drawerElement(experiment));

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
          <ViewExperimentDrawer
            open
            onClose={() => {}}
            experiment={experiment}
          />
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

/** The chart card titled `title`, with its subtitle. */
const cardTitled = (title: string) => {
  const card = screen
    .getByText(title, { selector: "[data-chart-card] span" })
    .closest<HTMLElement>("[data-chart-card]")!;
  return {
    card,
    subtitle: card.querySelector("[data-chart-card-subtitle]")?.textContent,
  };
};

describe("ViewExperimentDrawer in the frame", () => {
  it("renders inline results with the same status and no dialog", () => {
    render(
      <ViewExperimentDrawer
        open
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
    expect(screen.queryByText("Trials clear")).toBeNull();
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
        open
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
    expect(screen.getByText(/^Testing trial 5/u)).toBeTruthy();
    expect(
      screen
        .getAllByRole("slider")
        .every((slider) => slider.getAttribute("aria-disabled") === "true"),
    ).toBe(true);
  });

  it("keeps the settled outcome, with no second optimizer start", () => {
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
    // Optimize is the sweep's own control; an optimisation's frame has none.
    expect(screen.queryByRole("button", { name: /Optimize$/u })).toBeNull();
    expect(screen.queryByRole("button", { name: /Stop$/u })).toBeNull();
    expect(
      screen
        .getAllByRole("slider")
        .some((slider) => slider.getAttribute("aria-disabled") === "true"),
    ).toBe(false);
    expect(screen.getByText("Optimization stopped")).toBeTruthy();
    expect(document.querySelector("[data-study-header]")).toBeNull();
  });

  it("shows no objective or best-trial card for a sweep created without a study", () => {
    renderDrawer(sweep);

    expect(screen.queryByText("Objective by trial")).toBeNull();
    expect(screen.queryByText("Best trial so far")).toBeNull();
    expect(document.querySelector("[data-frame-row]")).toBeNull();
  });

  it("reads the objective card as 0 trials, without a metric, when the sweep's only study failed before its first step", () => {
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

    expect(cardTitled("Objective by trial").subtitle).toBe("0 trials");
    // Nothing is coming: the card says so instead of waiting for a step.
    expect(screen.getByTestId("objective-history").dataset.emptyLabel).toBe(
      "No trials run",
    );
    expect(cardTitled("Best trial so far").subtitle).toBe("");
    expect(screen.getByText("No best result found")).toBeTruthy();
  });

  it("waits for the first step in the objective card while the driving study has drawn none yet", () => {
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
      "Waiting for the first trial",
    );
    expect(screen.getByText("Waiting for the first result")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View best" })).toBeNull();
  });

  it("draws the study's objective in its own card beside the parameters while it drives the sweep and once it settles, at one layout", () => {
    const signatures = (["running", "cancelled"] as const).map((status) => {
      const view = renderDrawerWithStudy({ ...sweep, status: "idle" }, status);
      const objective = cardTitled("Objective by trial");
      expect(objective.subtitle).toMatch(/ · 4 trials · best 650\.500$/u);
      // The chart is never shorter than a metric card's plot; in a layout
      // with no height to measure it stays there.
      expect(screen.getByTestId("objective-history").style.height).toBe(
        "220px",
      );
      // The two cards share the row under the best trial, the surface beneath.
      const row = document.querySelector<HTMLElement>("[data-frame-row]")!;
      expect(
        [...row.querySelectorAll("[data-chart-card]")].map(
          (card) => card.querySelector("span")?.textContent,
        ),
      ).toEqual(["Objective by trial", "Parameters"]);
      expect(
        row.compareDocumentPosition(cardTitled("Best trial so far").card),
      ).toBe(Node.DOCUMENT_POSITION_PRECEDING);
      expect(
        row.compareDocumentPosition(screen.getByTestId("sweep-surface")),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      // Driving, the cards wear the optimizing tone.
      expect(objective.card.dataset.tone).toBe(
        status === "running" ? "optimizing" : "default",
      );
      const signature = frameLayoutSignature(view.container);
      view.unmount();
      return signature;
    });

    expect(signatures[1]).toEqual(signatures[0]);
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

describe("best trial cards", () => {
  const best = {
    trial: 2,
    objective: 650.5,
    parameters: { transmission_rate: 0.356, recovery_days: 10 },
  };

  it.each(["complete", "cancelled", "error"] as const)(
    "keeps best values after a %s search while the selection is elsewhere",
    (status) => {
      renderDrawerWithStudies(sweep, sweepStudy(sweep, { status, best }));
      const cells = within(
        document.querySelector<HTMLElement>("[data-best-trial-cells]")!,
      );
      expect(cells.getAllByRole("listitem")[0]!.textContent).toBe("Trial3");
      expect(cells.getByText("650.500")).toBeTruthy();
      expect(cells.getByText("Transmission rate")).toBeTruthy();
      expect(cells.getByText("0.356")).toBeTruthy();
      expect(cells.getByText("Recovery days")).toBeTruthy();
      expect(cells.getByText("10")).toBeTruthy();
      expect(
        (screen.getByRole("button", { name: "View best" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    },
  );

  it("saves the best trial's values as a scenario once the search has finished", () => {
    mutations.addScenario.mockClear();
    renderDrawerWithStudies(
      sweep,
      sweepStudy(sweep, { status: "complete", best }),
    );
    const save = screen.getByRole("button", {
      name: /Save as scenario$/,
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    fireEvent.click(save);

    expect(mutations.addScenario).toHaveBeenCalledTimes(1);
    const saved = mutations.addScenario.mock.calls[0]![0] as Scenario;
    expect(saved.id).not.toBe(sweep.scenario!.id);
    expect(saved.name).toBe(`Best of ${sweep.name}`);
    expect(saved.description).toContain("trial 3");
    expect(saved.scenarioParameters).toEqual([
      { identifier: "transmission_rate", type: "real", default: 0.356 },
      { identifier: "recovery_days", type: "integer", default: 10 },
    ]);
    expect(saved.initialState).toEqual(sweep.scenario!.initialState);
    expect(
      (
        screen.getByRole("button", {
          name: /Saved as scenario$/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("keeps Save as scenario disabled while the optimizer still runs", () => {
    renderDrawerWithStudies(
      sweep,
      sweepStudy(sweep, { status: "running", best }),
    );
    expect(
      (
        screen.getByRole("button", {
          name: /Save as scenario$/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows best so far without letting navigation interrupt the optimizer", () => {
    renderDrawerWithStudies(
      sweep,
      sweepStudy(sweep, { status: "running", best }),
    );
    expect(
      within(
        document.querySelector<HTMLElement>("[data-best-trial-cells]")!,
      ).getAllByRole("listitem")[0]!.textContent,
    ).toBe("Trial3");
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
    const cells = within(
      document.querySelector<HTMLElement>("[data-best-trial-cells]")!,
    );
    expect(cells.getByText("0.356")).toBeTruthy();
    expect(cells.getByText("98")).toBeTruthy();
    expect(cells.queryByText("0.359")).toBeNull();
    expect(cells.queryByText("99")).toBeNull();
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
      expect(
        (screen.getByRole("button", { name: label }) as HTMLButtonElement)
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

    expect(cardTitled("Objective by trial").subtitle).toMatch(
      / · 3 trials · best 700\.250$/u,
    );
    expect(screen.getByTestId("objective-history").dataset.xMax).toBe("30");
    expect(screen.getByText(/^Testing trial 4/u)).toBeTruthy();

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
    expect(screen.queryByText("Trials")).toBeNull();
    expect(screen.queryByText("Sensitivity analysis")).toBeNull();
    expect(document.querySelector("[data-steps-table]")).toBeNull();
  });

  it("shows optimization progress in the header and keeps the detailed study summary in Details", () => {
    renderDrawerWithStudy(idleSweep, "running");

    expect(document.querySelector("[data-study-header]")).toBeNull();
    expect(screen.getByText("Optimization trials")).toBeTruthy();
    expect(screen.getByText("4 / 30 trials")).toBeTruthy();
    expect(screen.getByText("Best trial so far")).toBeTruthy();
    expect(screen.getByText("Sensitivity analysis")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(5);
    expect(screen.getByTitle("Best trial")).toBeTruthy();
    // Every card, tile and study alike, is one row of the grid.
    const cards = frameLayoutSignature(document).cards;
    expect(cards.map(([title]) => title)).toEqual([
      "Best trial so far",
      "Objective by trial",
      "Parameters",
      "Surface",
      "Sensitivity analysis",
      "Trials",
      "Infected",
    ]);
    expect(cards.at(-1)![1]).toBe("220px");
    fireEvent.click(screen.getByRole("button", { name: "Experiment details" }));
    expect(document.querySelector("[data-study-header]")?.textContent).toMatch(
      /^Trial 5 of 30 · best trial so far: trial 3/u,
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

  const passRateCard = () =>
    screen
      .getByText("Constraint pass rate")
      .closest<HTMLElement>("[data-chart-card]")!;

  it("adds the Constraint pass rate card: one line per state constraint with a legend entry, the threshold, and the footer's picker and view button; the card fits one grid row", () => {
    renderDrawerWithStudies(constrainedSweep, settled);

    const card = passRateCard();
    expect(card.textContent).toContain("pass threshold 95%");
    expect(card.textContent).toContain(
      "1 parameter constraint checked before each trial",
    );
    expect(card.textContent).toMatch(/infeasible draws?/u);
    expect(card.querySelectorAll("[data-constraint-legend]")).toHaveLength(1);
    expect(card.textContent).toContain("Finished goods under 500");
    const chart = within(card).getByTestId("constraint-pass-rate");
    expect(chart.dataset.lines).toBe("stock-cap");
    expect(chart.dataset.threshold).toBe("95");
    expect(
      within(card).getByRole("button", { name: "Constraints shown" })
        .textContent,
    ).toContain("1 selected");
    expect(
      within(card).getByRole("button", { name: "Table view" }),
    ).toBeTruthy();
    // The footer's height comes out of the body's, so the card is one row.
    const body = card.querySelector<HTMLElement>("[data-chart-card-body]")!;
    expect(body.style.height).toBe(`${220 - 24 - 17}px`);
  });

  it("hides a constraint from the chart through the picker and swaps the chart for a table of the fractions", async () => {
    renderDrawerWithStudies(constrainedSweep, settled);
    const card = passRateCard();

    fireEvent.click(
      within(card).getByRole("button", { name: "Constraints shown" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        name: "Finished goods under 500",
      }),
    );
    await waitFor(() => {
      expect(
        within(card).getByTestId("constraint-pass-rate").dataset.lines,
      ).toBe("");
    });
    expect(card.querySelectorAll("[data-constraint-legend]")).toHaveLength(0);
    expect(card.textContent).toContain("0 selected");

    fireEvent.click(within(card).getByRole("button", { name: "Table view" }));
    expect(within(card).queryByTestId("constraint-pass-rate")).toBeNull();
    expect(within(card).getByRole("table")).toBeTruthy();
    expect(within(card).getByText("Trial")).toBeTruthy();
    expect(
      within(card).getByRole("button", { name: "Chart view" }),
    ).toBeTruthy();
  });

  const marginCard = () =>
    screen
      .getByText("Constraint safety margins")
      .closest<HTMLElement>("[data-chart-card]")!;

  it("adds the Constraint safety margins card: the first constraint's slack per trial, a Held / Broken legend, and the footer's constraint picker and view button", () => {
    renderDrawerWithStudies(constrainedSweep, settled);

    const card = marginCard();
    expect(card.textContent).toContain(
      "distance to the boundary at each trial's values",
    );
    expect(card.textContent).toContain("Held");
    expect(card.textContent).toContain("Broken");
    const chart = within(card).getByTestId("constraint-margins");
    expect(chart.dataset.series).toBe("rate-cap");
    // Every trial has a slack, the pruned draws included, and the pruned
    // ones are the negative ones.
    const margins = chart.dataset.margins!.split(",").map(Number);
    expect(margins).toHaveLength(fakeConstrainedStudyTrials.trials.length);
    expect(margins.some((margin) => margin < 0)).toBe(true);
    const picker = within(card).getByLabelText(
      "Constraint shown",
    ) as HTMLSelectElement;
    expect(picker.value).toBe("rate-cap");
    expect(card.textContent).toContain(
      constraintLabel(fakeStudyConstraints[0]!),
    );
    // The footer's height comes out of the body's, so the card is one row.
    const body = card.querySelector<HTMLElement>("[data-chart-card-body]")!;
    expect(body.style.height).toBe(`${220 - 24 - 17}px`);
  });

  it("switches the margins card to a metric constraint — its distance to the boundary in the compared quantity's units — and to a table of the same numbers", async () => {
    renderDrawerWithStudies(constrainedSweep, settled);
    const card = marginCard();

    fireEvent.change(within(card).getByLabelText("Constraint shown"), {
      target: { value: "stock-cap" },
    });
    await waitFor(() => {
      expect(
        within(card).getByTestId("constraint-margins").dataset.series,
      ).toBe("stock-cap");
    });
    expect(card.textContent).toContain(
      "distance to the boundary at each run's closest approach, averaged over runs",
    );
    // The fixture's margin is in finished goods, not percentage points:
    // 42 under the cap where every run held, 18 over it where runs leaked;
    // the pruned draws observed nothing, so their cells are empty.
    const margins = within(card)
      .getByTestId("constraint-margins")
      .dataset.margins!.split(",");
    expect(margins.some((margin) => margin === "")).toBe(true);
    expect(margins).toContain("42");
    expect(margins).toContain("-18");

    fireEvent.click(within(card).getByRole("button", { name: "Table view" }));
    expect(within(card).queryByTestId("constraint-margins")).toBeNull();
    expect(within(card).getByRole("table")).toBeTruthy();
    expect(within(card).getByText("Pass rate")).toBeTruthy();
    expect(within(card).getByText("Margin")).toBeTruthy();
    expect(within(card).getAllByText("−18").length).toBeGreaterThan(0);
    expect(within(card).getAllByText("+42").length).toBeGreaterThan(0);
    expect(
      within(card).getByRole("button", { name: "Chart view" }),
    ).toBeTruthy();
  });

  it("keeps constraint totals in Details and pass counts in the steps table", () => {
    renderDrawerWithStudies(constrainedSweep, settled);

    expect(screen.queryByText("Trials clear")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Experiment details" }));
    expect(screen.getByText("Trials clear")).toBeTruthy();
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

    expect(screen.queryByText("Constraint pass rate")).toBeNull();
    expect(screen.queryByText("Constraint safety margins")).toBeNull();
    expect(screen.queryByText("Trials clear")).toBeNull();
    expect(screen.queryByText("Runs passed")).toBeNull();
    expect(screen.getByText("Sensitivity analysis")).toBeTruthy();
  });
});

describe("ViewExperimentDrawer's Sensitivity analysis card", () => {
  const idleSweep: ExperimentRecord = { ...sweep, status: "idle" };

  const sensitivityCard = () =>
    screen
      .getByText("Sensitivity analysis")
      .closest<HTMLElement>("[data-chart-card]")!;
  const order = (card: HTMLElement) =>
    [...card.querySelectorAll<HTMLElement>("[data-importance-row]")].map(
      (row) => row.dataset.importanceRow,
    );

  it("draws one bar per optimized parameter, by importance, with the count in the subtitle, above the floor", () => {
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

    const card = sensitivityCard();
    expect(card.getAttribute("data-tone")).toBe("default");
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toMatch(/^Based on \d+ completed trials/u);
    expect(order(card)).toEqual([
      "production_rate",
      "selling_price",
      "marketing_spend",
    ]);
    // Bars are absolute shares on a 0–1 axis: the first (most important)
    // row is the longest.
    const widths = [
      ...card.querySelectorAll<SVGRectElement>("[data-importance-row] rect"),
    ].map((bar) => Number(bar.getAttribute("width")));
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBe(Math.max(...widths));
    expect(card.textContent).toContain("Parameter importance");
  });

  it("re-orders the rows alphabetically from the A → Z toggle and back by importance", () => {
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

    const card = sensitivityCard();
    const byImportance = order(card);
    fireEvent.click(within(card).getByText("A → Z"));
    expect(order(card)).toEqual(
      [...byImportance].sort((left, right) =>
        (left ?? "").localeCompare(right ?? ""),
      ),
    );
    fireEvent.click(within(card).getByText("Importance"));
    expect(order(card)).toEqual(byImportance);
  });

  it("mutes the card below the floor and says so in the subtitle, bars still drawn", () => {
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

    const card = sensitivityCard();
    expect(card.getAttribute("data-tone")).toBe("muted");
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toContain("Preliminary");
    expect(
      card.querySelector<HTMLElement>("[data-sensitivity-analysis]")?.dataset
        .belowFloor,
    ).toBe("true");
    expect(order(card).length).toBeGreaterThan(0);
  });

  it("shows the dashboard's waiting note while no estimate has arrived", () => {
    renderDrawerWithStudies(
      idleSweep,
      sweepStudy(idleSweep, {
        status: "running",
        input: fakeShortStudyInput,
        trials: fakeShortStudyTrials.trials,
        best: fakeShortStudyTrials.best,
      }),
    );

    const card = sensitivityCard();
    expect(
      card.querySelector("[data-chart-card-subtitle]")?.textContent,
    ).toMatch(/^No estimate yet/u);
    expect(order(card)).toEqual([]);
    expect(card.textContent).toContain("No importance estimate yet");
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
      "Best trial so far",
      "Objective by trial",
      "Parameters",
      "Surface",
      "Constraint pass rate",
      "Constraint safety margins",
      "Sensitivity analysis",
      "Trials",
      "Infected",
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
