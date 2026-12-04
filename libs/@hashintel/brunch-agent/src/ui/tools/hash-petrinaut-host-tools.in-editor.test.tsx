/** @vitest-environment jsdom */
/**
 * HASH's `petrinaut_create_experiment` against a real mounted editor: a real
 * experiment runs through the host tool, and its run's record is read at the
 * moment the tool's result resolves.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { hashProcessEditorId } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  type PetrinautDocHandle,
  type PetrinautExperimentResult,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";
import { createInProcessMonteCarloWorker } from "@hashintel/petrinaut-core/workers/monte-carlo";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginApi,
} from "@hashintel/petrinaut/ui/plugin";

import { roundTo } from "../experiment-run-source";
import { summariseRun } from "../experiment-run-summary";
import { expandRun, packRunWithin } from "../stored-experiment-run";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../testing/petrinaut-jsdom";
import { hashPetrinautHostTools } from "./hash-petrinaut-host-tools";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../testing/petrinaut-jsdom");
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
 * thread, and resolves with the plugin's api and the document handle.
 */
const mountEditor = async (
  net: SDCPN,
): Promise<{ api: EditorApi; handle: PetrinautDocHandle }> => {
  let api: EditorApi | undefined;
  const plugin = EditorPlugin((pluginApi) => {
    api = pluginApi;
    return {};
  });
  const handle = createJsonDocHandle({ initial: structuredClone(net) });
  render(
    <Petrinaut
      handle={handle}
      plugins={[plugin]}
      monteCarloWorkerFactory={createInProcessMonteCarloWorker}
    />,
  );
  return waitFor(() => {
    if (!api || api.document.net.get().places.length === 0)
      throw new Error("The editor has not mounted the net yet.");
    return { api, handle };
  });
};

const createExperimentTool = hashPetrinautHostTools.find(
  ({ toolName }) => toolName === "petrinaut_create_experiment",
);

/**
 * Runs `input` through the host tool on the mounted editor, and reads the
 * editor's experiment records in the same turn the tool's result resolves.
 */
const runCreateExperiment = async (
  { api, handle }: { api: EditorApi; handle: PetrinautDocHandle },
  input: Record<string, unknown>,
) => {
  if (!createExperimentTool)
    throw new Error("The page has no petrinaut_create_experiment.");
  const tool = createExperimentTool;
  return Promise.resolve(
    tool.execute({
      input: tool.inputParser.parse({
        editor_id: hashProcessEditorId,
        ...input,
      }),
      edit: api.document.edit,
      document: api.document,
      experiments: api.experiments,
      handle,
      readDiagnosticsContext: async () => "No diagnostics",
      toolCallId: "call",
      signal: new AbortController().signal,
    }),
  ).then((output) => ({
    output: output as PetrinautExperimentResult,
    records: api.experiments.records.get(),
  }));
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

test("a plain SIR run settles with Petrinaut's result alone, and its record holds every frame when the result resolves", async () => {
  const editor = await mountEditor(sirModel.petriNetDefinition);
  // The editor mounts no optimizer here, so only a plain run can be shown.
  expect(editor.api.experiments.optimizationUnavailableReason).not.toBeNull();

  const { output, records } = await runCreateExperiment(editor, sirRun);

  expect(output).toEqual({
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
  const record = records.find(({ id }) => id === output.experimentId);
  if (!record) throw new Error("The run's record is gone when run resolves.");
  expect(record).toMatchObject({ status: "complete", sweep: null });
  expect(record.metricFrames).toHaveLength(401);
  expect(record.metricFrames.at(-1)).toMatchObject({
    outputType: "distribution",
    time: 20,
    runSampleCount: 30,
  });

  // The record as it stands is what the reduction and the summary read.
  const { packed, fits } = packRunWithin(record);
  expect(fits).toBe(true);
  expect(packed.reduction).toMatchObject({
    maxPoints: 100,
    sourceFrames: { [record.metricSpecs[0]?.id ?? ""]: 401 },
  });
  const packedBytes = new TextEncoder().encode(JSON.stringify(packed)).length;
  expect(packedBytes).toBeLessThanOrEqual(64 * 1024);
  expect(expandRun(packed).metricFrames).toHaveLength(100);
  const summary = summariseRun(record, { mode: "simulate" });
  expect(summary).toMatch(
    /^\*\*Outbreak\*\*, 30 runs\.\n\n\*\*Infected Fraction\*\* \(distribution, 30 runs, t 0–20\): mean /u,
  );
  // The model's last mean is the one Petrinaut reports.
  expect(summary).toContain(
    `→ ${roundTo(output.metrics[0]?.value ?? Number.NaN, 4)},`,
  );
}, 60_000);
