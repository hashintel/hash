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

import { InProcessCheckWorker } from "../../../../testing/in-process-check-worker";
import {
  experimentCodeCheckerStartTimeLimitMs,
  experimentCodeCheckTimeLimitMs,
  runCheckedExperiment,
} from "./run-checked-experiment";
import { createCheckWorker } from "./run-checked-experiment/create-check-worker";

import type { CheckWorker } from "./run-checked-experiment/check-worker-protocol";
import type { PluginExperiments } from "@hashintel/petrinaut/ui/plugin";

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

const cancelled: PetrinautExperimentResult = {
  status: "cancelled",
  experimentId: null,
  name: "Outbreak",
  message: "Experiment cancelled",
  runsCompleted: 0,
  metrics: [],
};

/**
 * A run that, as Petrinaut's does, resolves as cancelled when its signal has
 * aborted, before it creates anything.
 */
const petrinautRun = () =>
  vi.fn<PluginExperiments["run"]>(async (_request, options) =>
    options?.signal?.aborted ? cancelled : completed,
  );

/** The plugin's document over `net`, every id canonical as the editor holds it. */
const documentOf = (net: SDCPN) => ({
  net: createReadableStore(canonicalizePetrinautIds(structuredClone(net))),
  imports: createReadableStore<ImportStates>(new Map()),
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
});

test("runs a request that compiles, unchanged", async () => {
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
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
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const result = await runCheckedExperiment(
    {
      document: documentOf({
        ...sir,
        metrics: (sir.metrics ?? []).map(
          ({ expression: _expression, ...metric }) => ({
            ...metric,
            code: "return 1 +;",
          }),
        ),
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

type StandInWorker = CheckWorker & {
  postMessage: Mock<CheckWorker["postMessage"]>;
  terminate: Mock<CheckWorker["terminate"]>;
  /** Posts `ready`, as the worker does once its module has loaded. */
  ready: () => void;
};

/**
 * A worker that posts only what a test tells it to: once `ready`, its check
 * never finishes, as a compile that runs away does.
 */
const standInWorker = (): StandInWorker => {
  const worker: StandInWorker = {
    onmessage: null,
    onerror: null,
    postMessage: vi.fn<CheckWorker["postMessage"]>(),
    terminate: vi.fn<CheckWorker["terminate"]>(),
    ready: () => worker.onmessage?.({ data: { kind: "ready" } }),
  };
  return worker;
};

/** The next check's worker: never answers, and is ready when it starts. */
const neverAnswering = () => {
  const worker = standInWorker();
  vi.mocked(createCheckWorker).mockImplementationOnce(async () => {
    // On a later task, as a worker posts, once the check is listening.
    setTimeout(() => worker.ready(), 0);
    return worker;
  });
  return worker;
};

/** The next check's worker, which loads when the test resolves `load`. */
const loadingLater = () => {
  const worker = standInWorker();
  const { promise, resolve } = Promise.withResolvers<CheckWorker>();
  vi.mocked(createCheckWorker).mockReturnValueOnce(promise);
  return { worker, load: () => resolve(worker) };
};

afterEach(() => {
  vi.useRealTimers();
});

test("stops a check that outlasts the time limit, and starts nothing", async () => {
  vi.useFakeTimers();
  const worker = neverAnswering();
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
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

test("stops a check when the call aborts, and leaves the cancelled result to the run", async () => {
  const worker = neverAnswering();
  const run = petrinautRun();
  const controller = new AbortController();
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  controller.abort();

  await expect(pending).resolves.toBe(cancelled);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledExactlyOnceWith(sirRequest, {
    signal: controller.signal,
  });
});

test("starts no worker for a call already aborted", async () => {
  vi.mocked(createCheckWorker).mockClear();
  const run = petrinautRun();
  const controller = new AbortController();
  controller.abort();
  const result = await runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  expect(result).toBe(cancelled);
  expect(createCheckWorker).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledExactlyOnceWith(sirRequest, {
    signal: controller.signal,
  });
});

test("checks again after a stopped check", async () => {
  const stopped = neverAnswering();
  const controller = new AbortController();
  const run = petrinautRun();
  const first = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  await vi.waitFor(() => expect(stopped.postMessage).toHaveBeenCalledOnce());
  controller.abort();
  await expect(first).resolves.toBe(cancelled);

  await expect(
    runCheckedExperiment(
      { document: documentOf(sir), experiments: { run } },
      sirRequest,
    ),
  ).resolves.toBe(completed);
  expect(run).toHaveBeenLastCalledWith(sirRequest, undefined);
});

test("gives two checks at once each their own answer, in a worker each", async () => {
  vi.mocked(createCheckWorker).mockClear();
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const broken = documentOf({
    ...sir,
    metrics: (sir.metrics ?? []).map(
      ({ expression: _expression, ...metric }) => ({
        ...metric,
        code: "return 1 +;",
      }),
    ),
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
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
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
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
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

test("stops a check whose worker doesn't load within its own limit, and blames no code", async () => {
  vi.useFakeTimers();
  const worker = standInWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  // Past the check's limit while loading: the check's limit hasn't started.
  await vi.advanceTimersByTimeAsync(experimentCodeCheckTimeLimitMs);
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(
    experimentCodeCheckerStartTimeLimitMs - experimentCodeCheckTimeLimitMs,
  );

  const result = await pending;
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
  expect(result).toMatchObject({ status: "error", experimentId: null });
  expect(result.message).toMatch(/could not start within 30 seconds/);
  expect(result.message).not.toMatch(/too large/);
});

test("times the check from the worker's ready, not from its start", async () => {
  vi.useFakeTimers();
  const worker = standInWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  // A slow load, within its limit.
  await vi.advanceTimersByTimeAsync(experimentCodeCheckerStartTimeLimitMs - 1);
  worker.ready();
  expect(worker.postMessage).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(experimentCodeCheckTimeLimitMs - 1);
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);

  const result = await pending;
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
  expect(result.message).toMatch(/took longer than 10 seconds/);
});

test("terminates a worker that loads after the call aborted", async () => {
  const { worker, load } = loadingLater();
  const run = petrinautRun();
  const controller = new AbortController();
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
    { signal: controller.signal },
  );
  controller.abort();
  await expect(pending).resolves.toBe(cancelled);
  load();
  await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledOnce());
  expect(worker.postMessage).not.toHaveBeenCalled();
});

test("terminates a worker that loads after the load's limit passed", async () => {
  vi.useFakeTimers();
  const { worker, load } = loadingLater();
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const pending = runCheckedExperiment(
    { document: documentOf(sir), experiments: { run } },
    sirRequest,
  );
  await vi.advanceTimersByTimeAsync(experimentCodeCheckerStartTimeLimitMs);
  await expect(pending).resolves.toMatchObject({ status: "error" });
  load();
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});

test("starts nothing when the net changes while its code is checked", async () => {
  const worker = new InProcessCheckWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const document = documentOf(sir);
  // The same net, as a new object: what any edit gives.
  const edited: SDCPN = { ...document.net.get() };
  const net = {
    ...document.net,
    get: vi.fn<() => SDCPN>(() => document.net.get()),
  };
  const post = worker.postMessage.bind(worker);
  // The edit lands once the check has read the net and is under way.
  vi.spyOn(worker, "postMessage").mockImplementation((request) => {
    post(request);
    net.get.mockReturnValue(edited);
  });
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const result = await runCheckedExperiment(
    { document: { ...document, net }, experiments: { run } },
    sirRequest,
  );
  expect(run).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: "error",
    experimentId: null,
    name: "Outbreak",
    runsCompleted: 0,
    metrics: [],
  });
  expect(result.message).toMatch(
    /net changed while its code was being checked/,
  );
});

test("starts nothing when the net's imports change while its code is checked", async () => {
  const worker = new InProcessCheckWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const document = documentOf(sir);
  const imports = {
    ...document.imports,
    get: vi.fn<() => ImportStates>(() => document.imports.get()),
  };
  const post = worker.postMessage.bind(worker);
  vi.spyOn(worker, "postMessage").mockImplementation((request) => {
    post(request);
    imports.get.mockReturnValue(new Map());
  });
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const result = await runCheckedExperiment(
    { document: { ...document, imports }, experiments: { run } },
    sirRequest,
  );
  expect(run).not.toHaveBeenCalled();
  expect(result.message).toMatch(
    /net changed while its code was being checked/,
  );
});

test("checks the net as it was when called, and starts nothing when it changes while the worker loads", async () => {
  const worker = standInWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const document = documentOf(sir);
  const asked = document.net.get();
  const net = { ...document.net, get: vi.fn<() => SDCPN>(() => asked) };
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const pending = runCheckedExperiment(
    { document: { ...document, net }, experiments: { run } },
    sirRequest,
  );
  // The edit lands while the worker loads, before it is ready.
  net.get.mockReturnValue({ ...asked });
  await vi.waitFor(() => expect(worker.onmessage).not.toBeNull());
  worker.ready();
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(worker.postMessage.mock.calls[0]?.[0].net).toBe(asked);
  worker.onmessage?.({ data: { kind: "checked", check: { ok: true } } });

  const result = await pending;
  expect(run).not.toHaveBeenCalled();
  expect(result).toMatchObject({ status: "error", experimentId: null });
  expect(result.message).toMatch(
    /net changed while its code was being checked/,
  );
});

test("starts nothing when the net's imports change while the worker loads", async () => {
  const worker = standInWorker();
  vi.mocked(createCheckWorker).mockResolvedValueOnce(worker);
  const document = documentOf(sir);
  const asked = document.imports.get();
  const imports = {
    ...document.imports,
    get: vi.fn<() => ImportStates>(() => asked),
  };
  const run = vi.fn<PluginExperiments["run"]>(async () => completed);
  const pending = runCheckedExperiment(
    { document: { ...document, imports }, experiments: { run } },
    sirRequest,
  );
  imports.get.mockReturnValue(new Map());
  await vi.waitFor(() => expect(worker.onmessage).not.toBeNull());
  worker.ready();
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(worker.postMessage.mock.calls[0]?.[0].imports).toBe(asked);
  worker.onmessage?.({ data: { kind: "checked", check: { ok: true } } });

  const result = await pending;
  expect(run).not.toHaveBeenCalled();
  expect(result.message).toMatch(
    /net changed while its code was being checked/,
  );
});
