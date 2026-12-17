import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";
import { compileHirArtifacts } from "@hashintel/petrinaut-core/hir";

import { experimentSdcpnWithMetrics } from "./experiment-sdcpn-with-metrics";
import { modelMetricCode } from "./model-metric-code";

import type { ExperimentMetricSpecInput } from "./context";
import type { Metric, SDCPN } from "@hashintel/petrinaut-core";

const queueLength: Metric = {
  id: "queue-length",
  name: "QueueLength",
  code: "return state.places.Queue.count;",
};

/** A queue served while the model's `QueueLength` metric says it holds work. */
const queueNet: SDCPN = {
  types: [],
  differentialEquations: [],
  parameters: [],
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "done",
      name: "Done",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "done", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "return metrics.QueueLength > 0;",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  metrics: [queueLength],
};

const expressionSpec = (
  id: string,
  label: string,
  code: string,
): ExperimentMetricSpecInput => ({
  id,
  label,
  kind: "expression",
  code,
  sampleRuns: "all",
  runOutput: { type: "distribution" },
});

const compile = (metricSpecs: readonly ExperimentMetricSpecInput[]) =>
  compileHirArtifacts(
    experimentSdcpnWithMetrics(queueNet, metricSpecs),
    DEFAULT_PETRINAUT_EXTENSIONS,
  );

describe("experimentSdcpnWithMetrics", () => {
  it("keeps a metric the experiment does not measure, so the transition that reads it compiles", () => {
    const { artifacts, failures } = compile([
      expressionSpec("served", "Served", "return state.places.Done.count;"),
    ]);

    expect(failures).toEqual([]);
    expect(artifacts.lambdas.serve?.placeNames).toEqual(["Queue"]);
    expect(artifacts.metrics.served?.placeNames).toEqual(["Done"]);
  });

  it("compiles an experiment's metric that reads a metric of the model", () => {
    const { artifacts, failures } = compile([
      expressionSpec("doubled", "Doubled", "return metrics.QueueLength * 2;"),
    ]);

    expect(failures).toEqual([]);
    expect(artifacts.metrics.doubled?.placeNames).toEqual(["Queue"]);
  });

  it("gives the name of a model's metric to no metric of the experiment, whatever its label", () => {
    const { artifacts, failures } = compile([
      expressionSpec("constant", "QueueLength", "return 100;"),
    ]);

    expect(failures).toEqual([]);
    // The transition still reads the model's metric, which counts the queue.
    expect(artifacts.lambdas.serve?.placeNames).toEqual(["Queue"]);
    expect(artifacts.metrics.constant?.placeNames).toEqual([]);
  });

  it("compiles a metric of the model from the code of the spec that carries its id", () => {
    const sdcpn = experimentSdcpnWithMetrics(queueNet, [
      expressionSpec(
        queueLength.id,
        "Queue length",
        "return state.places.Queue.count + state.places.Done.count;",
      ),
    ]);

    expect(sdcpn.metrics).toEqual([
      {
        ...queueLength,
        code: "return state.places.Queue.count + state.places.Done.count;",
      },
    ]);
  });

  it("compiles a metric written as an expression from the code of the spec that carries its id", () => {
    const written: Metric = {
      id: "waiting",
      name: "Waiting",
      title: "Waiting customers",
      expression: "Queue",
    };
    const net = { ...queueNet, metrics: [queueLength, written] };
    const sdcpn = experimentSdcpnWithMetrics(net, [
      expressionSpec(written.id, "Waiting", modelMetricCode(net, written.id)),
    ]);

    expect(sdcpn.metrics).toEqual([
      queueLength,
      {
        id: "waiting",
        name: "Waiting",
        title: "Waiting customers",
        code: 'return state.places["Queue"].count;',
      },
    ]);
    expect(sdcpn.metrics?.[1]).not.toHaveProperty("expression");
  });

  it("gives no code for a metric the model does not hold, nor for an expression that does not check", () => {
    const net: SDCPN = {
      ...queueNet,
      metrics: [{ id: "draft", name: "Draft", expression: "Queue +" }],
    };
    expect(modelMetricCode(net, "draft")).toBe("");
    expect(modelMetricCode(net, "missing")).toBe("");
    expect(modelMetricCode(queueNet, queueLength.id)).toBe(queueLength.code);
  });

  it("adds nothing for a spec that is no expression", () => {
    const sdcpn = experimentSdcpnWithMetrics(queueNet, [
      {
        id: "queue-tokens",
        label: "Queue tokens",
        kind: "placeTokenCountMean",
        placeId: "queue",
        sampleRuns: "all",
        runOutput: { type: "distribution" },
      },
    ]);

    expect(sdcpn.metrics).toEqual([queueLength]);
    expect(
      experimentSdcpnWithMetrics({ ...queueNet, metrics: undefined }, [])
        .metrics,
    ).toEqual([]);
  });
});
