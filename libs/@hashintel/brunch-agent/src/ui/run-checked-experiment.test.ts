import { expect, test, vi } from "vitest";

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

import { runCheckedExperiment } from "./run-checked-experiment";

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
