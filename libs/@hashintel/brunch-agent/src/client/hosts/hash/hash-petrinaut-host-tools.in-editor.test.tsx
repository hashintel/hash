/** @vitest-environment jsdom */
/**
 * HASH's `petrinaut_create_experiment` against a real mounted editor: a real
 * experiment runs through the host tool, its output carries the run's
 * summary, and the call's result metadata, built as the page builds it for
 * every browser tool, carries the run's reduced copy. An optimisation runs
 * with a fake optimizer that proposes fixed values through the editor's real
 * trial channel; everything else is the editor's own.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import * as v from "valibot";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { hashProcessEditorId } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  type PetrinautDocHandle,
  type PetrinautExperimentResult,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";
import {
  type PetrinautConnectedOptimization,
  type PetrinautOptimizationEvent,
  type PetrinautOptimizationInput,
  resolveTrialScenarioParameterValues,
} from "@hashintel/petrinaut-core/optimization";
import { createInProcessMonteCarloWorker } from "@hashintel/petrinaut-core/workers/monte-carlo";
import { PetrinautOptimizationContext } from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginApi,
} from "@hashintel/petrinaut/ui/plugin";

import { browserToolResultSchema } from "../../../contracts/conversation/client-tools/browser-tool-result";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "../petrinaut/brunch-petrinaut-tools";
import { roundTo } from "../petrinaut/experiments/experiment-run-source";
import { summariseRun } from "../petrinaut/experiments/experiment-run-summary";
import {
  expandRun,
  packRunWithin,
} from "../petrinaut/experiments/stored-experiment-run";
import { parseStoredRunMetadata } from "../petrinaut/experiments/stored-run-metadata";
import { hashPetrinautHostTools } from "./hash-petrinaut-host-tools";

import type { HostToolResultMetadata } from "../../../contracts/hosts/petrinaut/browser-metadata";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

afterEach(cleanup);

const EditorPlugin = definePetrinautPlugin({
  id: "test.hash-host-tools",
  name: "HASH host tools test",
  description: "Hands the test its plugin api.",
  author: "HASH",
  access: { document: "write", experiments: "write" },
});

type EditorApi = PluginApi<typeof EditorPlugin>;

/**
 * Mounts the editor over `net`, its experiments computed on the calling
 * thread, and resolves with the plugin's api and the document handle. With an
 * `optimizer`, the editor runs optimisations with it, as HASH's process editor
 * mounts one.
 */
const mountEditor = async (
  net: SDCPN,
  optimizer?: PetrinautConnectedOptimization,
): Promise<{ api: EditorApi; handle: PetrinautDocHandle }> => {
  let api: EditorApi | undefined;
  const plugin = EditorPlugin((pluginApi) => {
    api = pluginApi;
    return {};
  });
  const handle = createJsonDocHandle({ initial: structuredClone(net) });
  const editor = (
    <Petrinaut
      handle={handle}
      plugins={[plugin]}
      monteCarloWorkerFactory={createInProcessMonteCarloWorker}
    />
  );
  render(
    optimizer ? (
      <PetrinautOptimizationContext value={optimizer}>
        {editor}
      </PetrinautOptimizationContext>
    ) : (
      editor
    ),
  );
  return waitFor(() => {
    if (!api || api.document.net.get().places.length === 0)
      throw new Error("The editor has not mounted the net yet.");
    return { api, handle };
  });
};

/**
 * Runs `toolName` with `input` on the mounted editor as the page runs a
 * browser call: its input prepared, the host tool executed, then its result's
 * metadata built. Reads the editor's experiment records in the same turn the
 * tool's result resolves.
 */
const runHostTool = async (
  { api, handle }: { api: EditorApi; handle: PetrinautDocHandle },
  toolName: string,
  input: Record<string, unknown>,
  toolCallId: string,
) => {
  const tool = hashPetrinautHostTools.find(
    (candidate) => candidate.toolName === toolName,
  );
  if (!tool) throw new Error(`The page has no ${toolName}.`);
  const canonical = createCanonicalPetrinautHostTools({
    handle,
    readTitle: () => api.document.title.get(),
    replayReadiness: {
      status: "ready",
      replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    },
  });
  const issued = canonical.mapClientToolInput({
    input: { editor_id: hashProcessEditorId, ...input },
    toolCallId,
    toolName,
  });
  let handed: HostToolResultMetadata | undefined;
  const output = await Promise.resolve(
    tool.execute({
      input: tool.inputParser.parse(issued),
      edit: api.document.edit,
      document: api.document,
      experiments: api.experiments,
      handle,
      readDiagnosticsContext: async () => "No diagnostics",
      toolCallId,
      signal: new AbortController().signal,
      handResultMetadata: (fields) => {
        handed = fields;
      },
    }),
  );
  const records = api.experiments.records.get();
  return {
    output,
    metadata: canonical.clientToolResultMetadataFor(toolCallId, output, handed),
    records,
  };
};

const sirRun = {
  name: "Outbreak",
  scenarioId: "scenario__seasonal_flu",
  scenarioParameterValues: {},
  runCount: 30,
  seed: 1,
  dt: 0.05,
  maxTime: 20,
  metricIds: ["metric__infected_fraction"],
  execution: { mode: "simulate" },
};

test("a settled SIR run's output carries its summary, and its call's metadata carries the run's reduced copy", async () => {
  const editor = await mountEditor(sirModel.petriNetDefinition);
  // Without an optimizer the editor can run only plain experiments.
  expect(editor.api.experiments.optimizationUnavailableReason).not.toBeNull();

  const { output, metadata, records } = await runHostTool(
    editor,
    "petrinaut_create_experiment",
    sirRun,
    "run-call",
  );

  const { summary, ...result } = output as PetrinautExperimentResult & {
    summary: string;
  };
  expect(result).toEqual({
    status: "complete",
    experimentId: expect.any(String) as unknown,
    name: "Outbreak",
    runsCompleted: 30,
    metrics: [
      {
        id: expect.any(String) as unknown,
        label: "Infected Fraction",
        value: expect.any(Number) as unknown,
      },
    ],
  });
  const record = records.find(({ id }) => id === result.experimentId);
  if (!record) throw new Error("The run's record is gone when run resolves.");
  expect(record).toMatchObject({ status: "complete", sweep: null });
  expect(record.metricFrames).toHaveLength(401);

  // The summary is computed from the full record, as the model reads it.
  expect(summary).toBe(summariseRun(record, { mode: "simulate" }));
  expect(summary).toMatch(
    /^\*\*Outbreak\*\*, 30 runs\.\n\n\*\*Infected Fraction\*\* \(distribution, 30 runs, t 0–20\): mean /u,
  );
  // The model's last mean is the one Petrinaut reports.
  expect(summary).toContain(
    `→ ${roundTo(result.metrics[0]?.value ?? Number.NaN, 4)},`,
  );

  // The metadata keeps the revision fields and adds the run's copy.
  expect(metadata?.documentRevision).toEqual({
    before: expect.any(String) as unknown,
  });
  const stored = parseStoredRunMetadata(metadata);
  if (!stored || !("run" in stored))
    throw new Error("The call's metadata holds no copy of the run.");
  const packed = stored.run;
  expect(packed.format).toBe("brunch.petrinaut-run/1");
  expect(packed.reduction.maxPoints).toBe(100);
  expect(packed.reduction.packedBytes).toBeLessThanOrEqual(64 * 1024);
  const expanded = expandRun(packed);
  for (const { id } of record.metricSpecs)
    expect(
      expanded.metricFrames.filter(({ metricId }) => metricId === id),
    ).toHaveLength(100);

  // The result crosses the wire as it is, its added fields included.
  expect(v.parse(browserToolResultSchema, { output, metadata })).toEqual({
    output,
    metadata,
  });
}, 60_000);

/**
 * An optimizer that proposes `values` for `parameter` in order, one trial
 * each, through the editor's trial channel, and reports the lowest objective
 * as the best.
 */
const fixedValuesOptimizer = (
  parameter: string,
  values: readonly number[],
): PetrinautConnectedOptimization => ({
  kind: "connected",
  connect: (channel) => {
    const manifests = new Map<string, PetrinautOptimizationInput>();
    return {
      createOptimizationRun: (manifest) => {
        const runId = `run-${manifests.size}`;
        manifests.set(runId, manifest);
        return Promise.resolve({ runId });
      },
      async *attachOptimizationRun(runId, options) {
        const manifest = manifests.get(runId);
        if (!manifest) throw new Error(`No run ${runId} was created.`);
        let seq = 0;
        let best: {
          trial: number;
          parameters: Record<string, number>;
          objective: number;
        } | null = null;
        for (const [trial, value] of values.entries()) {
          const suggestedValues = { [parameter]: value };
          // oxlint-disable-next-line no-await-in-loop -- one trial at a time, as the optimizer proposes them.
          const outcome = await channel.evaluateTrial({
            runId,
            trial,
            manifest,
            suggestedValues,
            scenarioParameterValues: resolveTrialScenarioParameterValues(
              manifest,
              suggestedValues,
            ),
            seeds: [1, 2, 3],
            signal: options?.signal ?? new AbortController().signal,
          });
          seq += 1;
          if (
            outcome.kind === "objective" &&
            (!best || outcome.objective < best.objective)
          )
            best = {
              trial,
              parameters: suggestedValues,
              objective: outcome.objective,
            };
          const event: PetrinautOptimizationEvent = {
            type: "trial",
            trial,
            parameters: suggestedValues,
            objective: outcome.kind === "objective" ? outcome.objective : null,
            state: outcome.kind === "objective" ? "complete" : "pruned",
            best: null,
            seq,
          };
          yield event;
        }
        seq += 1;
        const complete: PetrinautOptimizationEvent = {
          type: "complete",
          requestedTrials: values.length,
          completedTrials: values.length,
          prunedTrials: 0,
          failedTrials: 0,
          best,
          resumable: true,
          seq,
        };
        yield complete;
      },
      cancelOptimizationRun: () => Promise.resolve(),
      extendOptimizationRun: () => Promise.resolve(),
      releaseOptimizationRun: () => Promise.resolve(),
      dispose: () => {},
    };
  },
});

type ExperimentRecord = ReturnType<
  EditorApi["experiments"]["records"]["get"]
>[number];

/**
 * Whether `record` is the settled record of an optimisation's best point: its
 * sweep computes nothing, it is selected at one point with `runs` finished
 * runs, and that point's objective is `objectiveValue`.
 */
const isSettledAtBest = (
  record: ExperimentRecord,
  objectiveMetricId: string,
  objectiveValue: number,
  runs: number,
): boolean => {
  const sweep = record.sweep;
  if (!sweep || sweep.computing || sweep.runsCompleted !== runs) return false;
  const selected = sweep.visited.find((cell) =>
    record.parameterAxes.every(({ identifier }) => {
      const range = sweep.selection[identifier];
      return (
        range !== undefined &&
        range.from === range.to &&
        cell.position[identifier] === range.from
      );
    }),
  );
  return selected?.means[objectiveMetricId] === objectiveValue;
};

// The best point is the second trial's, so the sweep is not left there, and
// with fewer runs per step than the run count it is refined after the search.
test.each([
  { variant: "already at the run count", runCount: 10, runsPerStep: 10 },
  { variant: "refined to the run count", runCount: 30, runsPerStep: 5 },
])(
  "an optimisation whose best point is $variant hands back the settled record of that point",
  async ({ runCount, runsPerStep }) => {
    const editor = await mountEditor(
      sirModel.petriNetDefinition,
      fixedValuesOptimizer("infected_ratio", [0.05, 0.01, 0.09, 0.03]),
    );
    const execution = {
      mode: "optimize",
      objectiveMetricId: "metric__infected_fraction",
      direction: "minimize",
      steps: 4,
      runsPerStep,
    } as const;

    const { output, metadata } = await runHostTool(
      editor,
      "petrinaut_create_experiment",
      {
        ...sirRun,
        name: "Search",
        runCount,
        scenarioParameterValues: {
          infected_ratio: { mode: "range", min: 0.01, max: 0.1 },
        },
        execution,
      },
      "optimise-call",
    );

    const { summary, ...result } = output as PetrinautExperimentResult & {
      summary: string;
    };
    expect(result).toMatchObject({
      status: "complete",
      runsCompleted: runCount,
      optimization: { parameters: { infected_ratio: 0.01 } },
    });
    const objectiveMetricId = result.metrics[0]?.id;
    const objectiveValue = result.optimization?.objectiveValue;
    if (objectiveMetricId === undefined || typeof objectiveValue !== "number")
      throw new Error("The optimisation reports no objective value.");

    // The record as it stands once the editor has published the best point.
    const settled = await waitFor(() => {
      const record = editor.api.experiments.records
        .get()
        .find(({ id }) => id === result.experimentId);
      if (
        !record ||
        !isSettledAtBest(record, objectiveMetricId, objectiveValue, runCount)
      )
        throw new Error("The best point's record has not settled yet.");
      return record;
    });

    // The model reads the best point's series at the result's run count.
    expect(summary).toBe(
      summariseRun(settled, { ...execution, objectiveMetricId }),
    );
    expect(summary).toContain("the series below are the best point's");
    expect(summary).toContain(`(distribution, ${runCount} runs, t 0–20)`);
    expect(summary).toContain(`→ ${roundTo(objectiveValue, 4)},`);

    // The stored copy is the settled record's.
    const stored = parseStoredRunMetadata(metadata);
    if (!stored || !("run" in stored))
      throw new Error("The call's metadata holds no copy of the run.");
    expect(stored.run).toEqual(packRunWithin(settled).packed);
    expect(expandRun(stored.run).sweep).toMatchObject({
      computing: false,
      runsCompleted: runCount,
    });
  },
  120_000,
);

test("another tool's call gets the metadata it got before", async () => {
  const editor = await mountEditor(sirModel.petriNetDefinition);
  const { metadata } = await runHostTool(
    editor,
    "petrinaut_get_net",
    { detail: "structure" },
    "read-call",
  );
  expect(metadata).toEqual({
    documentRevision: { before: expect.any(String) as unknown },
  });
}, 60_000);
