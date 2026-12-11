/** @vitest-environment jsdom */
/**
 * HASH's `petrinaut_create_experiment` against a real mounted editor: a real
 * experiment runs through the host tool, its output carries the run's
 * summary, and the call's result metadata, built as the page builds it for
 * every browser tool, carries the run's reduced copy.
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
import { createInProcessMonteCarloWorker } from "@hashintel/petrinaut-core/workers/monte-carlo";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginApi,
} from "@hashintel/petrinaut/ui/plugin";

import { browserToolResultSchema } from "../../client-tools/browser-tool-result";
import { roundTo } from "../../petrinaut/experiments/experiment-run-source";
import { summariseRun } from "../../petrinaut/experiments/experiment-run-summary";
import { expandRun } from "../../petrinaut/experiments/stored-experiment-run";
import { parseStoredRunMetadata } from "../../petrinaut/experiments/stored-run-metadata";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../testing/petrinaut-jsdom";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "./brunch-petrinaut-tools";
import { experimentProgress } from "./experiment-progress";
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

/**
 * Runs `toolName` with `input` on the mounted editor as the page runs a
 * browser call: its input prepared, the host tool executed, then its result's
 * metadata built. Reads the editor's experiment records in the same turn the
 * tool's result resolves, and the call's progress as the run reports it.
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
  const progress: unknown[] = [];
  const unsubscribe = experimentProgress.subscribe(() => {
    progress.push(experimentProgress.get(toolCallId));
  });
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
    }),
  ).finally(unsubscribe);
  const records = api.experiments.records.get();
  return {
    output,
    metadata: canonical.clientToolResultMetadataFor(toolCallId, output),
    records,
    progress,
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
  // The editor mounts no optimizer here, so only a plain run can be shown.
  expect(editor.api.experiments.optimizationUnavailableReason).not.toBeNull();

  const { output, metadata, records, progress } = await runHostTool(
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

  // Progress was kept under the call's id while it ran, and cleared after.
  expect(progress).toContainEqual(
    expect.objectContaining({
      experimentId: result.experimentId,
      phase: "running",
    }),
  );
  expect(progress.at(-1)).toBeUndefined();
  expect(experimentProgress.get("run-call")).toBeUndefined();
}, 60_000);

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
