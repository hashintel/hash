/** @vitest-environment jsdom */
/**
 * The experiment check against a real mounted editor: the net a plugin reads,
 * its imports, and the request's ids as the run resolves them.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  type PetrinautExperimentRequest,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginApi,
} from "@hashintel/petrinaut/ui/plugin";

import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../../testing/petrinaut-jsdom";
import { runCheckedExperiment } from "./run-checked-experiment";
import { checkExperimentCode } from "./run-checked-experiment/check-experiment-code";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

afterEach(cleanup);

const ProbePlugin = definePetrinautPlugin({
  id: "test.experiment-check",
  name: "Experiment check test",
  description: "Hands the test its plugin api.",
  author: "HASH",
  access: { document: "read", experiments: "write" },
});

type ProbeApi = PluginApi<typeof ProbePlugin>;

/** Mounts the editor over `net` and resolves with the plugin's api. */
const mountEditor = async (net: SDCPN): Promise<ProbeApi> => {
  let api: ProbeApi | undefined;
  const plugin = ProbePlugin((pluginApi) => {
    api = pluginApi;
    return {};
  });
  render(
    <Petrinaut
      handle={createJsonDocHandle({ initial: structuredClone(net) })}
      plugins={[plugin]}
    />,
  );
  return waitFor(() => {
    if (!api || api.document.net.get().places.length === 0)
      throw new Error("The editor has not mounted the net yet.");
    return api;
  });
};

const sir = sirModel.petriNetDefinition;

/** SIR's one scenario and one metric, by the ids the model reads off the net. */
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

/** The shipped check of `request` on the mounted editor's net. */
const checkOnEditor = (api: ProbeApi, request: PetrinautExperimentRequest) =>
  checkExperimentCode({
    net: api.document.net.get(),
    imports: api.document.imports.get(),
    extensions: api.document.extensions,
    request,
  });

test("the check reports a metric that doesn't compile with the message the run gives", async () => {
  const api = await mountEditor({
    ...sir,
    metrics: (sir.metrics ?? []).map(
      ({ expression: _expression, ...metric }) => ({
        ...metric,
        code: "const i = state.places.Infected.count;\nreturn i +;",
      }),
    ),
  });

  const check = checkOnEditor(api, sirRequest);
  expect(check).toMatchObject({
    ok: false,
    errors: [
      {
        item: "metric",
        name: "InfectedFraction",
        label: "Infected Fraction",
        message: "Expression expected.",
      },
    ],
  });
  const [error] = check.ok ? [] : check.errors;

  // The run reports the same mistake, after creating the experiment.
  const result = await api.experiments.run(sirRequest);
  expect(result.status).toBe("error");
  expect(result.message).toContain(
    `Metric "${error?.label}" did not compile: ${error?.message}`,
  );
  expect(api.experiments.records.get()).toHaveLength(1);
}, 30_000);

test("the check reports a scenario that doesn't compile with the message the run gives", async () => {
  const api = await mountEditor({
    ...sir,
    scenarios: (sir.scenarios ?? []).map((scenario) => ({
      ...scenario,
      parameterOverrides: { param__infection_rate: "1.5 *" },
      initialState: { type: "per_place", content: {} },
    })),
  });

  const check = checkOnEditor(api, sirRequest);
  expect(check).toMatchObject({
    ok: false,
    errors: [
      {
        item: "scenario",
        name: "SeasonalFlu",
        message: 'Parameter "infection_rate": Expression expected.',
      },
    ],
  });
  const [error] = check.ok ? [] : check.errors;

  const result = await api.experiments.run(sirRequest);
  expect(result.status).toBe("error");
  expect(result.message).toContain(error?.message);
  expect(api.experiments.records.get()).toHaveLength(0);
}, 30_000);

test("a checked run of a metric that doesn't compile creates no experiment and returns the errors", async () => {
  const api = await mountEditor({
    ...sir,
    metrics: (sir.metrics ?? []).map(
      ({ expression: _expression, ...metric }) => ({
        ...metric,
        code: "const i = state.places.Infected.count;\nreturn i +;",
      }),
    ),
  });

  const result = await runCheckedExperiment(api, sirRequest);

  expect(result).toMatchObject({
    status: "error",
    experimentId: null,
    message: expect.stringContaining(
      'Metric "Infected Fraction" did not compile: Expression expected.',
    ) as unknown,
  });
  expect(api.experiments.records.get()).toHaveLength(0);
}, 30_000);

test("a checked run of a request that compiles creates its experiment", async () => {
  const api = await mountEditor(sir);
  const run = vi.spyOn(api.experiments, "run");

  void runCheckedExperiment(api, sirRequest);

  await waitFor(() => expect(run).toHaveBeenCalledWith(sirRequest, undefined));
  await waitFor(() => expect(api.experiments.records.get()).toHaveLength(1));
}, 30_000);

test("a checked run aborted before it starts resolves as Petrinaut's cancelled run and creates nothing", async () => {
  const api = await mountEditor(sir);
  const controller = new AbortController();
  controller.abort();

  const result = await runCheckedExperiment(api, sirRequest, {
    signal: controller.signal,
  });

  expect(result).toEqual({
    status: "cancelled",
    experimentId: null,
    name: "Outbreak",
    message: "Experiment cancelled",
    runsCompleted: 0,
    metrics: [],
  });
  expect(api.experiments.records.get()).toHaveLength(0);
}, 30_000);
