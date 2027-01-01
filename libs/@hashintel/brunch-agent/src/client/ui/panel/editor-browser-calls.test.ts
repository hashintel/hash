import { expect, test, vi } from "vitest";

import { hashProcessEditorId } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createReadableStore,
  type PetrinautExperimentProgress,
  type PetrinautExperimentRequest,
  type PetrinautExperimentResult,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { definePetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { createEditorBrowserCalls } from "./editor-browser-calls";

import type { PetrinautAiAutomaticToolExecuteParams } from "../../tools/ai-automatic-tool";
import type { ExperimentRecord } from "@hashintel/petrinaut/react";
import type { PluginOpenWindow } from "@hashintel/petrinaut/ui/plugin";

const countId = toPetrinautId("count");
const waitId = toPetrinautId("wait");

const request: PetrinautExperimentRequest = {
  name: "Queue study",
  scenarioId: "scenario",
  scenarioParameterValues: {},
  runCount: 2,
  seed: 1,
  dt: 0.1,
  maxTime: 10,
  metricIds: [countId],
  execution: { mode: "simulate" },
};

const progressAt = (runsCompleted: number): PetrinautExperimentProgress => ({
  experimentId: "experiment",
  name: "Queue study",
  phase: "running",
  runsCompleted,
  runsTarget: 2,
});

const result: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment",
  name: "Queue study",
  runsCompleted: 2,
  metrics: [{ id: countId, label: "Count", value: 3 }],
};

const record: ExperimentRecord = {
  id: "experiment",
  name: "Queue study",
  createdAt: 0,
  scenarioId: "scenario",
  scenarioName: "Base",
  runCount: 2,
  seed: 1,
  dt: 0.1,
  clock: "time",
  maxTime: 10,
  status: "running",
  error: null,
  metricSpecs: [
    { kind: "expression", id: countId, label: "Count", code: "return 1;" },
    { kind: "expression", id: waitId, label: "Wait", code: "return 2;" },
  ],
  computeBackend: "cpu",
  computeBackendFallbackReason: null,
  simulatorLabel: "JS fixed step",
  startedAt: 0,
  finishedAt: null,
  progress: null,
  metricFrames: [],
  latestMetricFramesById: {},
  parameterAxes: [],
  sweep: null,
  sweepBatches: [],
  scenarioParameterValues: {},
  constraints: [],
  constraintPolicy: null,
  scenario: null,
};

/**
 * Starts one call of `toolName`, whose run the test drives: it reports
 * progress through `progress` and ends with `finish`.
 */
const startCall = ({
  toolName = "petrinaut_create_experiment",
  metricIds = [countId],
  records = [record],
}: {
  toolName?: string;
  metricIds?: string[];
  records?: readonly ExperimentRecord[];
} = {}) => {
  const openWindows = createReadableStore<readonly PluginOpenWindow[]>([]);
  const api = createTestEditorApi(undefined, {
    records: createReadableStore(records),
    openWindows,
  });
  const open = vi.spyOn(api.windows, "open");
  const received: PetrinautAiAutomaticToolExecuteParams["onProgress"][] = [];
  const outputs: PromiseWithResolvers<unknown>[] = [];
  const tool = definePetrinautAiAutomaticTool({
    toolName,
    inputParser: { parse: (value) => value },
    outputParser: { parse: (value) => value },
    execute: ({ onProgress }) => {
      const output = Promise.withResolvers<unknown>();
      received.push(onProgress);
      outputs.push(output);
      return output.promise;
    },
  });
  const calls = createEditorBrowserCalls({
    editor: { api, editRefusal: () => null },
    handle: createJsonDocHandle({
      initial: {
        places: [],
        transitions: [],
        types: [],
        parameters: [],
        differentialEquations: [],
      },
    }),
    automaticTools: () => [tool],
  });
  const run = (toolCallId = "call") =>
    calls.execute({
      submissionId: "submission",
      toolCallId,
      toolName,
      input: { editor_id: hashProcessEditorId, ...request, metricIds },
      signal: new AbortController().signal,
    });
  const settled = run();
  return {
    api,
    calls,
    open,
    openWindows,
    received,
    run,
    settled,
    progress: (runsCompleted: number) =>
      received.at(-1)?.(progressAt(runsCompleted)),
    finish: (output: unknown) => outputs.at(-1)?.resolve(output),
    state: () => calls.experiments.getSnapshot().call,
  };
};

test("HASH's experiment keeps its progress on every tick, then its result", async () => {
  const call = startCall();
  expect(call.state()).toEqual({ active: true });
  call.progress(0);
  expect(call.state()).toEqual({ active: true, progress: progressAt(0) });
  call.progress(1);
  expect(call.state()).toEqual({ active: true, progress: progressAt(1) });

  const output = { ...result, summary: "**Queue study**, 2 runs." };
  call.finish(output);
  await expect(call.settled).resolves.toEqual(output);
  expect(call.state()).toEqual({ active: false, result });
});

test("an output that is no experiment result settles the call and adds none to its state", async () => {
  const call = startCall();
  call.finish({ status: "complete" });
  await expect(call.settled).resolves.toEqual({ status: "complete" });
  expect(call.state()).toEqual({ active: false });
});

test("progress after the call has settled changes nothing", async () => {
  const call = startCall();
  call.finish(result);
  await call.settled;
  call.progress(1);
  expect(call.state()).toEqual({ active: false, result });
  expect(call.open).not.toHaveBeenCalled();
});

test("only HASH's experiment tool receives a progress listener", async () => {
  const call = startCall({ toolName: "petrinaut_read_guide" });
  call.finish("page");
  await call.settled;
  expect(call.received).toEqual([undefined]);
});

test("the first progress of a request with one metric opens that metric's heatmap, once", () => {
  const call = startCall();
  expect(call.open).not.toHaveBeenCalled();
  call.progress(0);
  call.progress(1);
  call.progress(2);
  expect(call.open).toHaveBeenCalledExactlyOnceWith(
    "petrinaut.experiment-card",
    {
      experimentId: "experiment",
      metricId: countId,
      view: { distributionView: "heatmap" },
    },
  );
  expect(call.openWindows.get()).toHaveLength(1);
});

test("a request with several metrics opens the experiment's window", () => {
  const call = startCall({ metricIds: [countId, waitId] });
  call.progress(0);
  expect(call.open).toHaveBeenCalledExactlyOnceWith("petrinaut.experiment", {
    experimentId: "experiment",
  });
});

test("a window closed mid-run stays closed, also when the call runs again", async () => {
  const call = startCall();
  call.progress(0);
  const [window] = call.openWindows.get();
  if (window === undefined) throw new Error("No window opened.");
  call.api.windows.close(window.key);
  call.progress(1);
  expect(call.openWindows.get()).toEqual([]);

  call.finish(result);
  await call.settled;
  const again = call.run();
  call.progress(0);
  call.finish(result);
  await again;
  expect(call.open).toHaveBeenCalledTimes(1);
});

test("each of two calls running at once opens its own window once", () => {
  const call = startCall({
    records: [record, { ...record, id: "other-experiment" }],
  });
  void call.run("other-call");
  const [first, second] = call.received;
  const otherProgress = { ...progressAt(0), experimentId: "other-experiment" };
  first?.(progressAt(0));
  second?.(otherProgress);
  first?.(progressAt(1));
  second?.({ ...otherProgress, runsCompleted: 1 });
  expect(call.open.mock.calls.map(([, params]) => params.experimentId)).toEqual(
    ["experiment", "other-experiment"],
  );
});

test("a refused window stops neither the run nor its progress, and isn't tried again", async () => {
  const call = startCall({ records: [] });
  call.progress(0);
  expect(call.open).toHaveReturnedWith({
    applied: false,
    reason: { kind: "no-such-experiment" },
  });
  call.progress(1);
  expect(call.open).toHaveBeenCalledTimes(1);
  expect(call.state()).toEqual({ active: true, progress: progressAt(1) });
  call.finish(result);
  await expect(call.settled).resolves.toEqual(result);
});
