import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  DiagnosticSeverity,
} from "@hashintel/petrinaut-core";
import { compileHirArtifacts } from "@hashintel/petrinaut-core/hir";

import {
  sdcpnWithMetric,
  summarizeMetricLspErrors,
  validateMetricCompiles,
} from "./metric-lsp";

import type { LanguageClientContextValue } from "../../../../../../react/lsp/context";
import type { Metric, SDCPN } from "@hashintel/petrinaut-core";

const queueLength: Metric = {
  id: "queue-length",
  name: "QueueLength",
  code: "return state.places.Queue.count;",
};

const served: Metric = {
  id: "served",
  name: "Served",
  code: "return state.places.Done.count;",
};

/** A queue and what left it, with a metric on each. */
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
  transitions: [],
  metrics: [queueLength, served],
};

/** The compiler itself, in place of the language worker that runs it. */
const compileInline: LanguageClientContextValue["requestHirArtifacts"] = (
  sdcpn,
  extensions,
  options,
) => Promise.resolve(compileHirArtifacts(sdcpn, extensions, options));

describe("metric LSP validation", () => {
  it("counts only error-severity diagnostics from the selected session", () => {
    const diagnostics = new Map([
      [
        "inmemory://sdcpn/_temp/metrics/current/code.ts",
        [
          { message: "error", severity: DiagnosticSeverity.Error },
          { message: "warning", severity: DiagnosticSeverity.Warning },
          { message: "hint", severity: DiagnosticSeverity.Hint },
        ],
      ],
      [
        "inmemory://sdcpn/_temp/metrics/other/code.ts",
        [{ message: "other", severity: DiagnosticSeverity.Error }],
      ],
    ]);

    expect(summarizeMetricLspErrors(diagnostics, "current")).toEqual({
      count: 1,
      firstMessage: "error",
    });
  });

  it("uses exact submit-time compilation as the mutation barrier", async () => {
    const requestHirArtifacts = vi.fn().mockResolvedValue({
      artifacts: {
        version: 4,
        fingerprint: "0000000000000000",
        dynamics: {},
        lambdas: {},
        kernels: {},
        metrics: {},
      },
      failures: [
        {
          itemId: "metric-id",
          itemType: "metric",
          diagnostics: [{ message: "Unsupported metric body" }],
        },
      ],
    });

    await expect(
      validateMetricCompiles({
        requestHirArtifacts,
        sdcpn: {
          types: [],
          differentialEquations: [],
          parameters: [],
          places: [],
          transitions: [],
        },
        extensions: {
          colors: true,
          stochasticity: true,
          dynamics: true,
          parameters: true,
          components: true,
        },
        metric: {
          id: "metric-id",
          name: "Metric",
          description: "",
          code: "return unsupported();",
        },
      }),
    ).resolves.toBe("Unsupported metric body");
  });

  it("compiles a new metric that reads a metric of the model", async () => {
    await expect(
      validateMetricCompiles({
        requestHirArtifacts: compileInline,
        sdcpn: queueNet,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        metric: {
          id: "metric-submit-validation",
          name: "Doubled",
          code: "return metrics.QueueLength * 2;",
        },
      }),
    ).resolves.toBeUndefined();
  });

  it("compiles an edited metric that reads another one, under the name being saved", async () => {
    await expect(
      validateMetricCompiles({
        requestHirArtifacts: compileInline,
        sdcpn: queueNet,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        metric: {
          ...served,
          name: "Share",
          code: "return metrics.QueueLength === 0 ? 0 : state.places.Done.count / metrics.QueueLength;",
        },
      }),
    ).resolves.toBeUndefined();
  });

  it("still names a metric the model does not hold", async () => {
    await expect(
      validateMetricCompiles({
        requestHirArtifacts: compileInline,
        sdcpn: queueNet,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        metric: {
          id: "metric-submit-validation",
          name: "Doubled",
          code: "return metrics.Missing * 2;",
        },
      }),
    ).resolves.toBe("Unknown metric `Missing`.");
  });
});

describe("sdcpnWithMetric", () => {
  it("puts the metric in the place of the one with its id and keeps the others", () => {
    const edited: Metric = { ...queueLength, name: "Waiting" };

    expect(sdcpnWithMetric(queueNet, edited).metrics).toEqual([edited, served]);
  });

  it("adds a metric the model does not hold after the others", () => {
    const added: Metric = { id: "doubled", name: "Doubled", code: "return 2;" };

    expect(sdcpnWithMetric(queueNet, added).metrics).toEqual([
      queueLength,
      served,
      added,
    ]);
    expect(
      sdcpnWithMetric({ ...queueNet, metrics: undefined }, added).metrics,
    ).toEqual([added]);
  });
});
