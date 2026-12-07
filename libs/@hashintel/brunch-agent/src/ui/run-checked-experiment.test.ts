import { afterEach, expect, type Mock, test, vi } from "vitest";

import {
  canonicalizePetrinautIds,
  createReadableStore,
  DEFAULT_PETRINAUT_EXTENSIONS,
  type ImportStates,
  type PetrinautExperimentRequest,
  type PetrinautExperimentResult,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";

import {
  experimentCodeCheckTimeLimitMs,
  runCheckedExperiment,
} from "./run-checked-experiment";
import { createCheckWorker } from "./run-checked-experiment/create-check-worker";
import { InProcessCheckWorker } from "./testing/in-process-check-worker";

import type { CheckWorker } from "./run-checked-experiment/check-worker-protocol";

const sir = sirModel.petriNetDefinition;

const sirRequest: PetrinautExperimentRequest = {
  name: "Outbreak",
  scenarioId: "scenario__seasonal_flu",
  scenarioParameterValues: {},
  runCount: 2,
  seed: 1,
  dt: 0.1,
  maxTime: 1,
  metricIds: ["metric__infected_fraction"],
  execution: { mode: "simulate" },
};

const completed: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment",
  name: "Outbreak",
  runsCompleted: 2,
  metrics: [],
};

/** The plugin's document over `net`, every id canonical as the editor holds it. */
const documentOf = (net: SDCPN) => ({
  net: createReadableStore(canonicalizePetrinautIds(structuredClone(net))),
  imports: createReadableStore<ImportStates>(new Map()),
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
});

test("runs a request that compiles, unchanged", async () => {
  const run = vi.fn(async () => completed);
  const signal = new AbortController().signal;
  await expect(
    runCheckedExperiment(
      { document: documentOf(sir), experiments: { run } },
      sirRequest,
      { signal },
    ),
  ).resolves.toBe(completed);
  expect(run).toHaveBeenCalledWith(sirRequest, { signal });
});

test("starts nothing for a request that doesn't compile, and fails as a run does", async () => {
  const run = vi.fn(async () => completed);
  const result = await runCheckedExperiment(
    {
      document: documentOf({
        ...sir,
        metrics: (sir.metrics ?? []).map((metric) => ({
          ...metric,
          code: "return 1 +;",
        })),
      }),
      experiments: { run },
    },
    sirRequest,
  );
  expect(run).not.toHaveBeenCalled();
  expect(result).toEqual({
    status: "error",
    experimentId: null,
    name: "Outbreak",
    message:
      'The experiment did not start because its code does not compile:\nMetric "Infected Fraction" did not compile: Expression expected.',
    runsCompleted: 0,
    metrics: [],
  });
});

/** A worker whose check never finishes, as a compile that runs away does. */
const neverAnswering = () => {
  const worker: CheckWorker & {
    postMessage: Mock<CheckWorker["postMessage"]>;
    terminate: Mock<CheckWorker["terminate"]>;
  } = {
    onmessage: null,
    onerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  return worker;
};

afterEach(() => {
  vi.useRealTimers();
});

test("stops a check that outlasts the time limit, and starts nothing", async () => {
  vi.useFakeTimers();
  const worker = neverAnswering();
  const run = vi.fn(async () => completed);
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  await vi.advanceTimersByTimeAsync(experimentCodeCheckTimeLimitMs - 1);
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);

  const result = await pending;
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "error",
    experimentId: null,
    name: "Outbreak",
    runsCompleted: 0,
    metrics: [],
  });
  expect(result.message).toMatch(/took longer than 10 seconds/);
});

test("stops a check when the call aborts, and resolves as a cancelled run", async () => {
  const worker = neverAnswering();
  const run = vi.fn(async () => completed);
  const controller = new AbortController();
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  controller.abort();

  await expect(pending).resolves.toEqual({
    status: "cancelled",
    experimentId: null,
    name: "Outbreak",
    message: "Experiment cancelled",
    runsCompleted: 0,
    metrics: [],
  });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});

test("starts no worker for a call already aborted", async () => {
  vi.mocked(createCheckWorker).mockClear();
  const run = vi.fn(async () => completed);
  const controller = new AbortController();
  controller.abort();
  const result = await runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  expect(result.status).toBe("cancelled");
  expect(createCheckWorker).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

test("checks again after a stopped check", async () => {
  const stopped = neverAnswering();
  const controller = new AbortController();
  const run = vi.fn(async () => completed);
  const first = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  await vi.waitFor(() => expect(stopped.postMessage).toHaveBeenCalledOnce());
  controller.abort();
  await first;

  await expect(
    runCheckedExperiment(
      { document: documentOf(sir), experiments: { run } },
      sirRequest,
    ),
  ).resolves.toBe(completed);
  expect(run).toHaveBeenCalledOnce();
});

test("gives two checks at once each their own answer, in a worker each", async () => {
  vi.mocked(createCheckWorker).mockClear();
  const run = vi.fn(async () => completed);
  const broken = documentOf({
    ...sir,
    metrics: (sir.metrics ?? []).map((metric) => ({
      ...metric,
      code: "return 1 +;",
    })),
  });
  const [good, bad] = await Promise.all([
    runCheckedExperiment(
      { document: documentOf(sir), experiments: { run } },
      sirRequest,
    ),
    runCheckedExperiment(
      { document: broken, experiments: { run } },
      sirRequest,
    ),
  ]);
  expect(good).toBe(completed);
  expect(bad.status).toBe("error");
  expect(run).toHaveBeenCalledOnce();
  expect(createCheckWorker).toHaveBeenCalledTimes(2);
});

test("fails without starting when the check's worker can't start", async () => {
  vi.mocked(createCheckWorker).mockRejectedValueOnce(
    new Error("Worker is not defined"),
  );
  const run = vi.fn(async () => completed);
  const result = await runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  expect(run).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "error",
    message:
      "The experiment did not start because its code could not be checked: Worker is not defined",
  });
});

test("terminates a worker that answered", async () => {
  const worker = new InProcessCheckWorker();
  const terminate = vi.spyOn(worker, "terminate");
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  await runCheckedExperiment(
    { document: documentOf(sir), experiments: { run: async () => completed } },
    sirRequest,
  );
  expect(terminate).toHaveBeenCalledOnce();
});

test("fails without starting when the check's worker script doesn't load", async () => {
  const worker = neverAnswering();
  const run = vi.fn(async () => completed);
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  worker.onerror?.({});
  await expect(pending).resolves.toMatchObject({
    status: "error",
    message:
      "The experiment did not start because its code could not be checked: The check's worker failed to start.",
  });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});
