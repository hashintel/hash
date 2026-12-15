import { describe, expect, it, vi } from "vitest";

import { sirModel } from "../examples/sir-model";
import { compileHirArtifacts } from "../hir/compile";
import { placeCountMetricSpecs } from "../simulators/experiment-reader";
import { assessSimulator } from "../simulators/simulator";
import { createWebGpuAdaptiveSimulator } from "./webgpu-adaptive-simulator";

import type {
  SimulationRequestBase,
  SimulatorRegistration,
} from "../simulators/simulator";

const sir = sirModel.petriNetDefinition;

const request = (): SimulationRequestBase => ({
  sdcpn: sir,
  hirArtifacts: compileHirArtifacts(sir, undefined, { includeHir: true })
    .artifacts,
  initialMarking: {},
  parameterValues: {},
  seed: 2,
  maxTime: 2,
});

const startExperiment = async (
  registration: SimulatorRegistration,
  samplePeriod?: number,
) => {
  const outcome = await assessSimulator(registration, {}, request());
  if (!outcome.ok || !outcome.offer.startExperiment) {
    throw new Error("The simulator should offer experiments");
  }
  return outcome.offer.startExperiment({
    runCount: 120,
    metricSpecs: placeCountMetricSpecs(sir.places),
    ...(samplePeriod === undefined ? {} : { samplePeriod }),
  });
};

describe("the WebGPU adaptive simulator", () => {
  it("leaves the sample period to the experiment", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    try {
      const assess = vi.fn().mockResolvedValue({
        eligible: false,
        blockers: [
          { code: "stop-here", message: "Stop here", origin: "environment" },
        ],
      });
      const registration = createWebGpuAdaptiveSimulator({
        loadBackend: () =>
          Promise.resolve({
            id: "webgpu",
            label: "GPU (WebGPU)",
            needsHirTrees: true,
            isAvailable: () => true,
            assess,
          }),
      }) as SimulatorRegistration;

      await startExperiment(registration, 0.5);
      await startExperiment(registration);
      // The backend's own engine runs it: no simulator is hosted.
      expect(
        assess.mock.calls.map(([sent]) => [sent.dt, sent.simulator]),
      ).toEqual([
        [0.5, undefined],
        [0.1, undefined],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses when its backend fails to load", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    try {
      const registration = createWebGpuAdaptiveSimulator({
        loadBackend: () =>
          Promise.reject(new Error("The chunk did not arrive")),
      }) as SimulatorRegistration;
      expect(await assessSimulator(registration, {}, request())).toMatchObject({
        ok: false,
        blockers: [{ code: "backend-failed-to-load", origin: "environment" }],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
