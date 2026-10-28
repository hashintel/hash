/**
 * @vitest-environment jsdom
 */
import { renderHook } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  type ExperimentResultsDependencies,
  experimentMetricTiles,
  experimentResultsModel,
  useExperimentResultsModel,
} from "./experiment-results";
import {
  makeConstrainedSweepExperiment,
  makeExperiment,
  makeParameterSweepExperiment,
} from "./experiments-story-fixtures";
import {
  fakeConstrainedStudyInput,
  fakeConstrainedStudyTrials,
  fakeStudyInput,
  fakeStudyTrials,
  makeOptimizationRecord,
} from "./study-fixtures";

import type { ExperimentRecord } from "../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../react/optimizations/context";
import type { ComputeBatch } from "../shared/drawer-frame";
import type { ResultsStat } from "../shared/results-model";

// uPlot reads `matchMedia` as it loads, which jsdom lacks; the model builds
// the tiles but never renders a timeline.
vi.mock("./experiment-metric-timeline", () => ({
  DEFAULT_METRIC_VIEW_SETTINGS: {},
  describeMetricView: () => "",
  ExperimentMetricTimeline: () => null,
  MetricViewMenu: () => null,
}));

// The objective card draws through uPlot; the model hands it the study and no more.
vi.mock("./sweep-study/objective-by-trial", () => ({
  ObjectiveByTrial: () => null,
}));

// The pass-rate chart draws through uPlot too.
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
  ConstraintPassRateChart: () => null,
}));

// Saving the best trial as a scenario needs a Petrinaut instance's mutations.
vi.mock("../../../../../../react/hooks/use-petrinaut-mutations", () => ({
  usePetrinautMutations: () => ({ addScenario: vi.fn() }),
}));

const idleOptimizer: ExperimentResultsDependencies["optimizer"] = {
  study: null,
  driving: null,
  start: null,
  stop: () => {},
  discard: () => {},
};

const dependencies: Omit<ExperimentResultsDependencies, "tiles"> = {
  actions: {
    cancelExperiment: vi.fn(),
    removeExperiment: vi.fn(),
    setSweepSelection: vi.fn(),
  },
  optimizer: idleOptimizer,
  onClose: () => {},
  workflow: {
    saved: false,
    saveResults: vi.fn(),
    saveAndCreateDashboard: vi.fn(),
    modifyAndRerun: vi.fn(),
    stressTestBest: null,
  },
  saveBest: {
    save: null,
    reason: "No optimization to save from",
    savedName: null,
  },
};

const model = (
  experiment: ExperimentRecord,
  overrides: Partial<ExperimentResultsDependencies> = {},
) =>
  experimentResultsModel(experiment, {
    tiles: experimentMetricTiles(
      experiment.metricFrames,
      experiment.metricSpecs,
    ),
    ...dependencies,
    ...overrides,
  });

/** The props of the element a model slot holds. */
const propsOf = <Props,>(node: ReactNode): Props =>
  (node as ReactElement<Props>).props;

const detailsOf = (result: ReturnType<typeof model>) =>
  propsOf<{
    stats: readonly Pick<ResultsStat, "id" | "label" | "value">[];
    batches: readonly ComputeBatch[];
    children: ReactNode;
  }>(result.header.headline);

const statTexts = (experiment: ExperimentRecord) =>
  Object.fromEntries(
    detailsOf(model(experiment)).stats.map((stat) => [
      stat.label,
      stat.value.text,
    ]),
  );

/** The Parameters card: across the body for a sweep on its own, in the row once it has a study. */
const parametersOf = (result: ReturnType<typeof model>) =>
  [...result.bands, ...result.row].find((band) => band.title === "Parameters")!;

/** The Best trial so far card, across the body once the sweep has a study. */
const bestTrialOf = (result: ReturnType<typeof model>) =>
  result.bands.find((band) => band.title === "Best trial so far")!;

/** The View best button: the last of the best-trial card's header actions. */
/** The View best button: the last of the Best trial card's trailing actions. */
const viewBestOf = (result: ReturnType<typeof model>) =>
  propsOf<{ children: ReactNode[] }>(bestTrialOf(result).trailing).children.at(
    -1,
  );

/** The navigator's props inside the Parameters card: the last of its content. */
const navigatorOf = (result: ReturnType<typeof model>) =>
  propsOf<{
    status: { following: unknown; computing: boolean };
    disabled: boolean;
  }>(
    propsOf<{ children: ReactNode[] }>(parametersOf(result).content)
      .children[1],
  );

/** The surface's props. */
const surfaceOf = (result: ReturnType<typeof model>) =>
  propsOf<{ following: boolean; disabled: boolean; tone: string }>(
    result.surface,
  );

/** The footer's buttons: Cancel or null, then Close. */
const footerButtonsOf = (result: ReturnType<typeof model>) =>
  propsOf<{ children: ReactNode[] }>(result.footer).children;

/** The model with every element reduced to whether it is there: what must not change with a study's status. */
const shapeOf = (result: ReturnType<typeof model>) => ({
  title: result.header.title,
  headline: isValidElement(result.header.headline),
  stats: result.header.stats.map((stat) => stat.label),
  bands: result.bands.map(({ more: _more, content, trailing, ...band }) => ({
    ...band,
    content: isValidElement(content),
    trailing: isValidElement(trailing),
  })),
  row: result.row.map(({ more: _more, content, trailing, ...band }) => ({
    ...band,
    content: isValidElement(content),
    trailing: isValidElement(trailing),
  })),
  surface: isValidElement(result.surface),
  metrics: result.metrics && {
    ...result.metrics,
    tiles: result.metrics.tiles.length,
    cards: isValidElement(result.metrics.cards),
  },
  after: isValidElement(result.after),
});

const sweep = makeParameterSweepExperiment();

/** The sweep once its selection is fully sampled and no batch publishes progress. */
const idleSweep: ExperimentRecord = {
  ...sweep,
  status: "idle",
  progress: null,
  sweep: {
    ...sweep.sweep!,
    computing: false,
    runsCompleted: sweep.runCount,
    runsSampled: sweep.runCount,
    runTarget: null,
  },
  sweepBatches: [],
};

describe("experimentResultsModel for a running sweep", () => {
  const result = model(sweep);

  it("titles the experiment with details available separately", () => {
    expect(result.header.title).toBe("SIR transmission sweep");
    expect(isValidElement(result.header.headline)).toBe(true);
  });

  it("keeps the sweep header to its status and moves sampling and compute into details", () => {
    expect(result.header.status).toEqual({
      label: "Running",
      tone: "active",
      widest: "Initializing",
    });
    // A sweep never finishes and its runs are per batch: no Runs, no Elapsed.
    expect(Object.keys(statTexts(sweep))).toEqual([
      "Runs sampled",
      "Errors",
      "Simulation time",
    ]);
    expect(statTexts(sweep)["Simulation time"]).toMatch(/ \/ 180$/u);
    expect(statTexts(sweep)["Runs sampled"]).toMatch(/^\d+ \/ 100 runs$/u);
    expect(detailsOf(result).batches.length).toBe(sweep.sweepBatches.length);
    expect(result.header.compute).toBeNull();
    expect(result.header.activity).toBeNull();
    expect(result.header.stats).toEqual([]);
    expect(result.header.note).toBeNull();
  });

  it("labels the selection's batch Selection and lets the sliders move", () => {
    const computing = model({
      ...sweep,
      sweepBatches: [
        { id: 1, kind: "selection", runCount: 8, completedRuns: 3 },
      ],
    });
    expect(detailsOf(computing).batches).toEqual([
      {
        id: "1",
        label: "Selection",
        tone: "priority",
        runCount: 8,
        completedRuns: 3,
      },
    ]);
    expect(navigatorOf(computing)).toMatchObject({
      status: { following: null, computing: true },
      disabled: false,
    });
    // Cancel offered, the finished actions not.
    expect(isValidElement(footerButtonsOf(computing)[0])).toBe(false);
    expect(isValidElement(footerButtonsOf(computing)[1])).toBe(true);
  });

  it("lays the Parameters card, the surface and one tile per metric out, with no steps", () => {
    expect(result.bands.map((band) => band.title)).toEqual(["Parameters"]);
    expect(result.row).toEqual([]);
    expect(result.bands[0]).toMatchObject({
      subtitle: "",
      trailing: null,
      more: null,
      tone: "default",
    });
    expect(isValidElement(result.surface)).toBe(true);
    expect(result.metrics).toMatchObject({
      key: sweep.id,
      contentEpoch: sweep.sweep!.selectionKey,
      plotHeight: 220,
      tone: "default",
      cards: null,
      timeDomain: [0, sweep.maxTime],
    });
    expect(result.metrics!.tiles.map((tile) => tile.title)).toEqual(
      sweep.metricSpecs.map((spec) => spec.label),
    );
    expect(
      result.metrics!.tiles.every((tile) => tile.metricName === null),
    ).toBe(true);
    expect(result.after).toBeNull();
    expect(isValidElement(result.footer)).toBe(true);
  });
});

describe("experimentResultsModel for an idle sweep", () => {
  const result = model(idleSweep);

  it("reads Ready with completed simulation time in details", () => {
    expect(result.header.status).toMatchObject({
      label: "Ready",
      tone: "neutral",
    });
    expect(statTexts(idleSweep)["Simulation time"]).toBe("180 / 180");
    expect(statTexts(idleSweep)["Runs sampled"]).toBe("100 / 100 runs");
    expect(detailsOf(result).batches).toEqual([]);
    expect(result.header.progress).toBe(100);
    // Nothing computes: the finished actions show and Cancel does not.
    expect(isValidElement(footerButtonsOf(result)[0])).toBe(true);
    expect(isValidElement(footerButtonsOf(result)[1])).toBe(false);
  });

  it("keeps the simulated time at zero for a sweep that has computed nothing", () => {
    const fresh: ExperimentRecord = {
      ...idleSweep,
      finishedAt: null,
      sweep: { ...idleSweep.sweep!, runsCompleted: 0, runsSampled: 0 },
    };
    expect(statTexts(fresh)["Simulation time"]).toBe("0 / 180");
    expect(statTexts(fresh)["Runs sampled"]).toBe("0 / 100 runs");
    expect(model(fresh).header.progress).toBe(0);
  });

  it("keeps every run at the end of the simulated time once the sweep is cancelled, and at zero when it computed nothing", () => {
    expect(
      statTexts({ ...idleSweep, status: "cancelled" })["Simulation time"],
    ).toBe("180 / 180");
    const fresh: ExperimentRecord = {
      ...idleSweep,
      status: "cancelled",
      finishedAt: null,
      sweep: { ...idleSweep.sweep!, runsCompleted: 0, runsSampled: 0 },
    };
    expect(statTexts(fresh)["Simulation time"]).toBe("0 / 180");
  });

  it("locks the sliders and the surface once the sweep is cancelled, not after a failed selection", () => {
    const cancelled = model({ ...idleSweep, status: "cancelled" });
    expect(navigatorOf(cancelled).disabled).toBe(true);
    expect(surfaceOf(cancelled)).toMatchObject({
      following: false,
      disabled: true,
    });
    // A failure belongs to the selection that failed: the next move computes.
    const failed = model({
      ...idleSweep,
      status: "error",
      error: "device lost",
    });
    expect(navigatorOf(failed).disabled).toBe(false);
    expect(surfaceOf(failed).disabled).toBe(false);
    expect(navigatorOf(result).disabled).toBe(false);
    expect(surfaceOf(result).disabled).toBe(false);
  });

  it("puts the error in the note row when the sweep failed", () => {
    const failed = {
      ...idleSweep,
      status: "error" as const,
      error: "worker crashed",
    };
    expect(model(failed).header.note).toEqual({
      content: "worker crashed",
      tone: "error",
    });
    expect(model(failed).header.status.tone).toBe("error");
  });
});

describe("experimentResultsModel for a plain experiment", () => {
  it("shows the metric cards alone, with no band, no surface and no selection column", () => {
    const plain = makeExperiment(1, {
      metricSpecs: sweep.metricSpecs,
      metricFrames: sweep.metricFrames,
    });
    const result = model(plain);
    expect(result.bands).toEqual([]);
    expect(result.surface).toBeNull();
    expect(Object.keys(statTexts(plain))).toEqual([
      "Runs",
      "Errors",
      "Simulation time",
      "Elapsed time",
    ]);
    expect(statTexts(plain).Runs).toMatch(/^\d+ active, \d+ complete$/u);
    // The clock ticks in a leaf of its own, so the model is not rebuilt with it.
    expect(isValidElement(statTexts(plain)["Elapsed time"])).toBe(true);
    expect(result.metrics?.tiles).toHaveLength(sweep.metricSpecs.length);
    expect(result.metrics?.contentEpoch).toBe("");
  });

  it("has no metrics grid without configured metrics", () => {
    expect(model(makeExperiment(1)).metrics).toBeNull();
  });
});

describe("result header progress", () => {
  it("shows completed runs and keeps failed runs visible", () => {
    const plain = makeExperiment(1);
    const result = model({
      ...plain,
      progress: { ...plain.progress!, completedRuns: 640, erroredRuns: 2 },
    });
    expect(result.header.stats.map((stat) => stat.value.text)).toEqual([
      "640 / 1,000 runs",
      "2 failed runs",
    ]);
  });

  it("shows the full count for completed experiments without a progress snapshot", () => {
    const result = model(
      makeExperiment(1, { status: "complete", progress: null }),
    );
    expect(result.header.stats.map((stat) => stat.value.text)).toEqual([
      "1,000 / 1,000 runs",
    ]);
  });
});

describe("useExperimentResultsModel", () => {
  it("hands every tile the same frames across a publish that keeps the frames array", () => {
    const { result, rerender } = renderHook(
      ({ experiment }: { experiment: ExperimentRecord }) =>
        useExperimentResultsModel(experiment, () => {}),
      { initialProps: { experiment: sweep } },
    );
    const before = result.current.metrics!.tiles;
    expect(before[0]!.frames.length).toBeGreaterThan(0);

    // A progress-only publish: a new record whose frames are the same array.
    rerender({
      experiment: {
        ...sweep,
        progress: {
          ...sweep.progress!,
          completedRuns: sweep.progress!.completedRuns + 1,
        },
      },
    });

    const after = result.current.metrics!.tiles;
    expect(after).toBe(before);
    expect(after[0]!.frames).toBe(before[0]!.frames);
  });
});

/** A study started from the sweep: four steps landed, one of them pruned, the third the best. */
const sweepStudy = (
  status: OptimizationRecord["status"],
  input = fakeStudyInput,
  trials = fakeStudyTrials.trials,
): OptimizationRecord => ({
  ...makeOptimizationRecord({
    input,
    status,
    trials: trials.slice(0, 4),
    best: { trial: 2, parameters: {}, objective: 650.5 },
  }),
  id: "study",
  origin: { kind: "sweep", experimentId: sweep.id },
  completedTrials: 3,
  prunedTrials: 1,
  failedTrials: 0,
});

/** The optimizer with `study` as the sweep's study. */
const withStudy = (
  study: OptimizationRecord,
  driving: ExperimentResultsDependencies["optimizer"]["driving"] = null,
): ExperimentResultsDependencies["optimizer"] => ({
  ...idleOptimizer,
  study,
  driving,
});

describe("experimentResultsModel with the optimizer", () => {
  const study = sweepStudy("running");
  const driving = { step: 5, total: 30 };
  it("offers manual optimization for an eligible sweep and hides it while locked", () => {
    const start = vi.fn(() => Promise.resolve());
    const optimizer = { ...idleOptimizer, start };
    expect(
      propsOf<{ onStart: unknown }>(
        parametersOf(model(idleSweep, { optimizer })).trailing,
      ).onStart,
    ).toBe(start);
    expect(
      parametersOf(model({ ...idleSweep, requestActive: true }, { optimizer }))
        .trailing,
    ).toBeNull();
    expect(
      parametersOf(model({ ...idleSweep, status: "cancelled" }, { optimizer }))
        .trailing,
    ).toBeNull();
    // An optimisation experiment (a sweep with a study) offers no second start.
    expect(
      parametersOf(
        model(idleSweep, {
          optimizer: {
            ...withStudy({ ...sweepStudy("running"), status: "complete" }),
            start,
          },
        }),
      ).trailing,
    ).toBeNull();
  });
  /** The record between two steps: the session idles until the next point. */
  const betweenSteps = model(idleSweep, {
    optimizer: withStudy(study, driving),
  });

  it("puts Stop on the Parameters card only while the study drives the sweep", () => {
    expect(parametersOf(model(sweep)).trailing).toBeNull();
    const stop = vi.fn();
    const drivingCard = parametersOf(
      model(sweep, {
        optimizer: { ...withStudy(study, driving), stop },
      }),
    );
    expect(
      propsOf<{ children: string; onClick: () => void }>(drivingCard.trailing),
    ).toMatchObject({ children: "Stop", "data-sweep-optimizing": true });
    propsOf<{ onClick: () => void }>(drivingCard.trailing).onClick();
    expect(stop).toHaveBeenCalledOnce();
    expect(
      parametersOf(
        model(idleSweep, {
          optimizer: withStudy({ ...study, status: "complete" }),
        }),
      ).trailing,
    ).toBeNull();
  });

  it("turns the cards and the surface purple while a study drives the sweep", () => {
    const result = model(sweep, { optimizer: withStudy(study, driving) });
    expect([...result.bands, ...result.row].map((band) => band.tone)).toEqual([
      "optimizing",
      "optimizing",
      "optimizing",
    ]);
    expect(surfaceOf(result)).toMatchObject({
      following: true,
      disabled: true,
      tone: "optimizing",
    });
  });

  it("reads Optimizing from the study across the gap between steps, with Cancel offered", () => {
    expect(betweenSteps.header.status).toEqual({
      label: "Optimizing",
      tone: "active",
      widest: "Initializing",
    });
    expect(isValidElement(footerButtonsOf(betweenSteps)[0])).toBe(false);
    expect(isValidElement(footerButtonsOf(betweenSteps)[1])).toBe(true);
  });

  it("fills the progress bar with the steps finished, not the step's runs", () => {
    expect(betweenSteps.header.progress).toBeCloseTo((4 / 30) * 100);
  });

  it("names the step on the computing batch and the navigator, whose sliders lock", () => {
    const result = model(
      {
        ...sweep,
        sweepBatches: [
          { id: 7, kind: "selection", runCount: 8, completedRuns: 3 },
        ],
      },
      { optimizer: withStudy(study, driving) },
    );
    expect(detailsOf(result).batches.map((batch) => batch.label)).toEqual([
      "Trial 5",
    ]);
    expect(navigatorOf(result)).toMatchObject({
      status: { following: { kind: "following", step: 5, total: 30 } },
      disabled: true,
    });
  });

  it("puts the best trial across the body and the objective chart beside the parameters whenever the sweep has a study, driving or settled", () => {
    expect(model(sweep).row).toEqual([]);
    // A sweep alone keeps the surface beside its cards; a study stacks them.
    expect(model(sweep).stackColumns).toBe(false);
    for (const result of [
      betweenSteps,
      model(idleSweep, {
        optimizer: withStudy({ ...study, status: "complete" as const }),
      }),
    ]) {
      expect(result.bands.map((band) => band.title)).toEqual([
        "Best trial so far",
      ]);
      expect(result.row.map((band) => band.title)).toEqual([
        "Objective by trial",
        "Parameters",
      ]);
      expect(isValidElement(result.row[0]!.content)).toBe(true);
      expect(result.stackColumns).toBe(true);
      // The sliders sit in the parameters table, above the status line.
      const [table] = propsOf<{ children: ReactNode[] }>(
        parametersOf(result).content,
      ).children;
      expect(propsOf<{ best: unknown }>(table).best).toBe(study.best);
    }
    expect(
      propsOf<{ study: unknown }>(betweenSteps.row[0]!.content).study,
    ).toBe(study);
    expect(bestTrialOf(betweenSteps).subtitle).toBe(
      "Adjusted profit · 4 trials",
    );
    expect(bestTrialOf(betweenSteps).tone).toBe("optimizing");
  });

  it("restores all best parameter values together on the sweep grid", () => {
    const setSweepSelection = vi.fn();
    const finished = {
      ...study,
      status: "complete" as const,
      best: {
        trial: 2,
        objective: 650.5,
        parameters: { transmission_rate: 0.356, recovery_days: 10 },
      },
    };
    const result = model(idleSweep, {
      actions: { ...dependencies.actions, setSweepSelection },
      optimizer: withStudy(finished),
    });
    const viewBest = propsOf<{ onClick: () => void; disabled: boolean }>(
      viewBestOf(result),
    );
    expect(viewBest.disabled).toBe(false);
    expect(setSweepSelection).not.toHaveBeenCalled();
    viewBest.onClick();
    expect(setSweepSelection).toHaveBeenCalledExactlyOnceWith(idleSweep.id, {
      transmission_rate: { from: 32, to: 32 },
      recovery_days: { from: 8, to: 8 },
    });
  });

  it("does not restore best values while locked or with an incomplete best result", () => {
    const best = {
      trial: 2,
      objective: 650.5,
      parameters: { transmission_rate: 0.356, recovery_days: 10 },
    };
    for (const result of [
      model(idleSweep, { optimizer: withStudy({ ...study, best }, driving) }),
      model(
        { ...idleSweep, requestActive: true },
        { optimizer: withStudy({ ...study, status: "complete", best }) },
      ),
      model(
        { ...idleSweep, status: "cancelled" },
        { optimizer: withStudy({ ...study, status: "complete", best }) },
      ),
      model(idleSweep, {
        optimizer: withStudy({
          ...study,
          status: "complete",
          best: { ...best, parameters: { transmission_rate: 0.356 } },
        }),
      }),
    ]) {
      expect(propsOf<{ disabled: boolean }>(viewBestOf(result)).disabled).toBe(
        true,
      );
    }
  });

  it("stops the study before cancelling the sweep", () => {
    const stop = vi.fn();
    const cancelExperiment = vi.fn();
    const result = model(sweep, {
      actions: { ...dependencies.actions, cancelExperiment },
      optimizer: { ...withStudy(study, driving), stop },
    });
    propsOf<{ onClick: () => void }>(footerButtonsOf(result)[1]).onClick();
    expect(stop).toHaveBeenCalledOnce();
    expect(cancelExperiment).toHaveBeenCalledWith(sweep.id);
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(
      cancelExperiment.mock.invocationCallOrder[0]!,
    );
  });

  it("offers the finished actions in the footer and routes each to the workflow", () => {
    const workflow = {
      saved: false,
      saveResults: vi.fn(),
      saveAndCreateDashboard: vi.fn(),
      modifyAndRerun: vi.fn(),
      stressTestBest: null,
    };
    const result = model(idleSweep, { workflow });
    const actions = propsOf<{ children: ReactNode[] }>(
      footerButtonsOf(result)[0],
    ).children.map((action) =>
      propsOf<{ children: ReactNode; disabled?: boolean; onClick: () => void }>(
        action,
      ),
    );
    expect(actions.map((action) => action.children)).toEqual([
      "Save results",
      "Save and create dashboard",
      "Modify and rerun",
    ]);
    expect(actions[0]!.disabled).toBe(false);
    actions[0]!.onClick();
    actions[1]!.onClick();
    actions[2]!.onClick();
    expect(workflow.saveResults).toHaveBeenCalledOnce();
    expect(workflow.saveAndCreateDashboard).toHaveBeenCalledOnce();
    expect(workflow.modifyAndRerun).toHaveBeenCalledOnce();
  });

  it("marks saved results in the footer and disables saving again", () => {
    const result = model(idleSweep, {
      workflow: { ...dependencies.workflow, saved: true },
    });
    const save = propsOf<{ children: ReactNode[] }>(footerButtonsOf(result)[0])
      .children[0];
    expect(
      propsOf<{ children: ReactNode; disabled?: boolean }>(save),
    ).toMatchObject({ children: "Results saved", disabled: true });
  });

  it("discards the study with the experiment from Remove", () => {
    const discard = vi.fn();
    const removeExperiment = vi.fn();
    const onClose = vi.fn();
    const result = model(idleSweep, {
      actions: { ...dependencies.actions, removeExperiment },
      optimizer: { ...withStudy({ ...study, status: "complete" }), discard },
      onClose,
    });
    propsOf<{ onClick: () => void }>(result.footerSecondary).onClick();
    expect(discard).toHaveBeenCalledOnce();
    expect(removeExperiment).toHaveBeenCalledWith(sweep.id);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps a settled study's outcome on the navigator's status line and frees the sliders", () => {
    const finished = {
      ...study,
      status: "complete" as const,
      completedTrials: 29,
    };
    const result = model(idleSweep, { optimizer: withStudy(finished) });
    expect(result.header.status.label).toBe("Ready");
    expect(parametersOf(result).tone).toBe("default");
    expect(navigatorOf(result)).toMatchObject({
      status: {
        following: {
          kind: "settled",
          summary: "Optimization complete",
        },
      },
      disabled: false,
    });
  });

  it("puts a failed study's error in the note row, after the experiment's own", () => {
    const failed = {
      ...study,
      status: "error" as const,
      error: "The in-browser optimizer could not start",
    };
    const result = model(idleSweep, { optimizer: withStudy(failed) });
    expect(result.header.note).toEqual({
      content: "The in-browser optimizer could not start",
      tone: "error",
    });
    expect(
      model(
        { ...idleSweep, error: "worker crashed" },
        { optimizer: withStudy(failed) },
      ).header.note?.content,
    ).toBe("worker crashed");
  });
});

describe("experimentResultsModel with constraints", () => {
  const constrained = makeConstrainedSweepExperiment();

  it("gives the Parameters card no fold without constraints", () => {
    expect(parametersOf(model(sweep)).more).toBeNull();
  });

  it("folds the constraints behind the Parameters card's footer from creation on", () => {
    const more = parametersOf(model(constrained)).more;
    expect(more).toMatchObject({
      show: "Show 2 constraints",
      hide: "Hide constraints",
    });
    expect(isValidElement(more!.content)).toBe(true);
    expect(
      parametersOf(
        model({
          ...constrained,
          constraints: constrained.constraints.slice(0, 1),
        }),
      ).more?.show,
    ).toBe("Show 1 constraint");
  });

  it("changes nothing else about the model", () => {
    const shape = (result: ReturnType<typeof model>) => ({
      ...shapeOf(result),
      status: result.header.status,
    });
    expect(shape(model(constrained))).toEqual(shape(model(sweep)));
  });
});

describe("experimentResultsModel with a study", () => {
  const driving = { step: 5, total: 30 };
  const runningStudy = sweepStudy("running");
  const running = model(idleSweep, {
    optimizer: withStudy(runningStudy, driving),
  });

  it("shows nothing of a study for a sweep created without one", () => {
    const result = model(sweep);
    expect(isValidElement(result.header.headline)).toBe(true);
    expect(Object.keys(statTexts(sweep))).toEqual([
      "Runs sampled",
      "Errors",
      "Simulation time",
    ]);
    expect(result.metrics?.cards).toBeNull();
    expect(result.after).toBeNull();
  });

  it("fills the headline, the Steps column, the Sensitivity card and the steps table from the study", () => {
    expect(isValidElement(running.header.headline)).toBe(true);
    expect(detailsOf(running).stats.map((stat) => stat.label)).toEqual([
      "Runs sampled",
      "Errors",
      "Simulation time",
      "Trials",
    ]);
    const steps = detailsOf(running).stats.find((stat) => stat.id === "steps")!;
    expect(steps.value.text).toBe("4 / 30");
    expect(running.header.stats.some((stat) => stat.id === "best")).toBe(false);
    const cards = propsOf<{ children: ReactNode[] }>(
      running.metrics!.cards,
    ).children;
    // No constraints: neither constraint card, only the sensitivity card.
    expect(cards[0]).toBeNull();
    expect(cards[1]).toBeNull();
    expect(propsOf<{ plotHeight: number }>(cards[2]).plotHeight).toBe(220);
    expect(
      propsOf<{ bestTrial: number | null; optimization: OptimizationRecord }>(
        running.after,
      ),
    ).toMatchObject({ bestTrial: 2, optimization: { id: "study" } });
  });

  it("hands the objective card the study", () => {
    expect(running.row[0]!.title).toBe("Objective by trial");
    expect(running.row[0]!.subtitle).toBe(
      "Adjusted profit · 4 trials · best 650.500",
    );
    expect(propsOf<{ study: unknown }>(running.row[0]!.content).study).toBe(
      runningStudy,
    );
  });

  it("adds Steps clear and the Constraints card only for a constrained study, in the card's tone", () => {
    const constrained = model(makeConstrainedSweepExperiment(), {
      optimizer: withStudy(
        sweepStudy(
          "running",
          fakeConstrainedStudyInput,
          fakeConstrainedStudyTrials.trials,
        ),
        driving,
      ),
    });
    expect(detailsOf(constrained).stats.map((stat) => stat.label)).toEqual([
      "Runs sampled",
      "Errors",
      "Simulation time",
      "Trials",
      "Trials clear",
    ]);
    const stepsClear = detailsOf(constrained).stats.find(
      (stat) => stat.id === "steps-clear",
    )!;
    expect(stepsClear.value.text).toMatch(/^\d+ \/ \d+ · \d+%$/u);
    expect(
      detailsOf(constrained).stats.find((stat) => stat.id === "steps")?.value
        .text,
    ).toBe("4 / 30 · 60 runs each");
    const cards = propsOf<{ children: ReactNode[] }>(
      constrained.metrics!.cards,
    ).children;
    expect(
      propsOf<{ tone: string; plotHeight: number }>(cards[0]),
    ).toMatchObject({ tone: "optimizing", plotHeight: 220 });
    // The experiment's own constraints do not add the column; the study's do.
    expect(
      model(makeConstrainedSweepExperiment(), {
        optimizer: withStudy(sweepStudy("running"), driving),
      }).header.stats.some((stat) => stat.id === "steps-clear"),
    ).toBe(false);
  });

  it("keeps every slot but Stop and the tone once the study settles, stopped or failed", () => {
    const runningShape = shapeOf(running);
    for (const status of ["cancelled", "error"] as const) {
      const settled = model(idleSweep, {
        optimizer: withStudy({
          ...sweepStudy(status),
          error: status === "error" ? "worker crashed" : null,
        }),
      });
      expect(parametersOf(settled).tone).toBe("default");
      // The best trial keeps its View best button; Stop leaves the Parameters card.
      expect(shapeOf(settled)).toEqual({
        ...runningShape,
        bands: runningShape.bands.map((band) => ({
          ...band,
          tone: "default",
        })),
        row: runningShape.row.map((band) => ({
          ...band,
          tone: "default",
          trailing: false,
        })),
      });
    }
  });

  it("gives two renders of a sweep created without a study one shape", () => {
    expect(shapeOf(model(idleSweep))).toEqual(
      shapeOf(model({ ...idleSweep, status: "cancelled" })),
    );
  });
});
