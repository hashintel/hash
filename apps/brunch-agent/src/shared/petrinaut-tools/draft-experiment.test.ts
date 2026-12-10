import { describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  draftPetrinautExperimentInputSchema,
  draftPetrinautExperimentOutputSchema,
} from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { createDraftExperimentTool } from "./draft-experiment.ts";

import type { BrowserToolExecutor } from "../conversation/browser-tool-executor.ts";
import type { FlueLogger } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const experiment = {
  name: "Vans on the parcel route",
  scenarioId: "scenario-peak",
  scenarioParameterValues: {
    vans: { mode: "range" as const, min: 2, max: 8 },
  },
  runCount: 40,
  seed: 7,
  dt: 0.5,
  maxTime: 120,
  metricIds: ["metric-wait", "metric-late"],
  execution: {
    mode: "optimize" as const,
    objectiveMetricId: "metric-wait",
    direction: "minimize" as const,
    steps: 10,
    runsPerStep: 4,
  },
};

const input = {
  experiment,
  declarations: [
    {
      subject: "maxTime",
      statement: "120 model minutes: the two-hour peak window.",
    },
    {
      subject: "metric-late",
      statement: "Late parcels are reported, not enforced.",
    },
  ],
  unsupported: [
    {
      condition: "No parcel may wait more than 30 minutes.",
      reason:
        "The request carries no constraints, so the threshold is not enforced.",
      reportedByMetricId: "metric-late",
    },
  ],
};

const withExperiment = (
  patch: Partial<
    Omit<typeof experiment, "scenarioParameterValues"> & {
      scenarioParameterValues: Record<string, unknown>;
    }
  >,
) => ({
  ...input,
  experiment: { ...experiment, ...patch },
});

describe("draft_petrinaut_experiment input schema", () => {
  test("names the tool", () => {
    expect(brunchTools.draftPetrinautExperiment).toBe(
      "draft_petrinaut_experiment",
    );
  });

  test("accepts an integer range and a disclosed restriction without protocol identity", () => {
    const parsed = draftPetrinautExperimentInputSchema.parse(input);
    expect(parsed.experiment.execution.mode).toBe("optimize");
    expect(parsed.unsupported[0]?.reportedByMetricId).toBe(
      toPetrinautId("metric-late"),
    );
    expect(parsed.unsupported[0]?.blocksRun).toBe(true);
    expect(
      draftPetrinautExperimentInputSchema.parse({
        ...input,
        unsupported: [{ ...input.unsupported[0], blocksRun: false }],
      }).unsupported[0]?.blocksRun,
    ).toBe(false);
  });

  test("rejects claiming that an unselected metric will be reported", () => {
    const result = draftPetrinautExperimentInputSchema.safeParse({
      ...input,
      unsupported: [
        { ...input.unsupported[0], reportedByMetricId: "metric-not-selected" },
      ],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([
      "unsupported",
      0,
      "reportedByMetricId",
    ]);
  });

  test("rejects an objective that is not among the saved metrics", () => {
    const result = draftPetrinautExperimentInputSchema.safeParse(
      withExperiment({
        execution: { ...experiment.execution, objectiveMetricId: "metric-x" },
      }),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(
      /objective must be included in metricIds/u,
    );
  });

  test("rejects a time step longer than the horizon", () => {
    expect(
      draftPetrinautExperimentInputSchema.safeParse(
        withExperiment({ dt: 200, maxTime: 120 }),
      ).success,
    ).toBe(false);
  });

  test("rejects a search budget above the host's bound", () => {
    const tooMany = draftPetrinautExperimentInputSchema.safeParse(
      withExperiment({
        runCount: 1000,
        execution: { ...experiment.execution, steps: 100, runsPerStep: 200 },
      }),
    );
    expect(tooMany.success).toBe(false);
    const overRunCount = draftPetrinautExperimentInputSchema.safeParse(
      withExperiment({
        runCount: 3,
        execution: { ...experiment.execution, runsPerStep: 4 },
      }),
    );
    expect(overRunCount.success).toBe(false);
  });

  test("rejects an optimization with no varied parameter", () => {
    expect(
      draftPetrinautExperimentInputSchema.safeParse(
        withExperiment({
          scenarioParameterValues: { vans: { mode: "fixed", value: 4 } },
        }),
      ).success,
    ).toBe(false);
  });

  test("rejects an inverted range", () => {
    expect(
      draftPetrinautExperimentInputSchema.safeParse(
        withExperiment({
          scenarioParameterValues: { vans: { mode: "range", min: 8, max: 2 } },
        }),
      ).success,
    ).toBe(false);
  });

  test("rejects duplicate metric IDs", () => {
    expect(
      draftPetrinautExperimentInputSchema.safeParse(
        withExperiment({ metricIds: ["metric-wait", "metric-wait"] }),
      ).success,
    ).toBe(false);
  });

  test("has no constraint carriage: a constraints field is rejected", () => {
    const result = draftPetrinautExperimentInputSchema.safeParse({
      ...input,
      experiment: {
        ...experiment,
        constraints: [{ metricId: "metric-late", max: 0 }],
      },
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/constraints/u);
  });

  test("requires at least one declaration", () => {
    expect(
      draftPetrinautExperimentInputSchema.safeParse({
        ...input,
        declarations: [],
      }).success,
    ).toBe(false);
  });

  test("serialises to JSON Schema without dropping the request fields", () => {
    const draftPetrinautExperimentInputJsonSchema =
      draftPetrinautExperimentInputSchema["~standard"].jsonSchema.input({
        target: "draft-2020-12",
      }) as { properties?: Record<string, unknown> } | undefined;
    expect(draftPetrinautExperimentInputJsonSchema?.properties).toBeDefined();
    expect(
      Object.keys(
        draftPetrinautExperimentInputJsonSchema?.properties ?? {},
      ).sort(),
    ).toEqual(["declarations", "experiment", "unsupported"]);
    const experimentJsonSchema = draftPetrinautExperimentInputJsonSchema
      ?.properties?.experiment as {
      properties?: Record<string, unknown>;
    };
    expect(Object.keys(experimentJsonSchema.properties ?? {}).sort()).toEqual([
      "dt",
      "execution",
      "maxTime",
      "metricIds",
      "name",
      "runCount",
      "scenarioId",
      "scenarioParameterValues",
      "seed",
    ]);
  });
});

describe("draft_petrinaut_experiment output schema", () => {
  test("carries the browser's preparation status and diagnostics", () => {
    expect(
      draftPetrinautExperimentOutputSchema.safeParse({
        status: "drafted",
        summary: "Vary vans 2–8; minimize metric-wait.",
        diagnostics: [],
      }).success,
    ).toBe(true);
    expect(
      draftPetrinautExperimentOutputSchema.safeParse({
        status: "running",
        summary: "",
        diagnostics: [],
      }).success,
    ).toBe(false);
  });
});

describe("createDraftExperimentTool", () => {
  test("authorizes against a prior read, then awaits the browser preparation in band", async () => {
    const authorizeDraft = vi.fn<() => Promise<void>>(async () => {});
    const prepared = {
      status: "drafted" as const,
      summary: "Drafted.",
      diagnostics: [],
    };
    const executeBrowserTool = vi.fn<BrowserToolExecutor>(async () => ({
      output: prepared,
    }));
    const tool = createDraftExperimentTool({
      authorizeDraft,
      executeBrowserTool,
    });
    await expect(
      tool.run({ data: input, toolCallId: "draft-1" } as never),
    ).resolves.toEqual({
      output: { brunchBrowserResult: true, output: prepared },
      terminate: false,
    });
    expect(authorizeDraft).toHaveBeenCalledWith("draft-1");
    expect(executeBrowserTool).toHaveBeenCalledWith({
      toolName: brunchTools.draftPetrinautExperiment,
      input,
      toolCallId: "draft-1",
      signal: undefined,
    });
  });

  test("fails closed for an absent read", async () => {
    const executeBrowserTool = vi.fn<BrowserToolExecutor>(async () => ({
      output: null,
    }));
    await expect(
      createDraftExperimentTool({
        executeBrowserTool,
        authorizeDraft: async () => {
          throw new Error("Absent canonical read");
        },
      }).run({ toolCallId: "draft-1", data: input } as never),
    ).rejects.toThrow(/Absent canonical read/u);
    expect(executeBrowserTool).not.toHaveBeenCalled();
  });
});

describe("createDraftExperimentTool with short element IDs", () => {
  const scenarioId = "5ce0a1e0-0000-4000-8000-000000000001";
  const waitId = "3e7a0000-0000-4000-8000-000000000002";
  const lateId = "1a7e0000-0000-4000-8000-000000000003";

  /** A conversation that read a net with one scenario and two metrics. */
  const history = async (): Promise<FlueConversationSnapshot> =>
    ({
      messages: [
        {
          id: "a1",
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "read",
              toolName: "readNetStructure",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: {
                  title: "Net",
                  definition: {
                    places: [],
                    transitions: [],
                    types: [],
                    parameters: [],
                    differentialEquations: [],
                    scenarios: [{ id: scenarioId, name: "Peak" }],
                    metrics: [
                      { id: waitId, name: "Wait" },
                      { id: lateId, name: "Late" },
                    ],
                  },
                },
                metadata: { documentRevision: { before: "r1" } },
              },
            },
          ],
        },
      ],
    }) as unknown as FlueConversationSnapshot;

  const written = {
    ...input,
    experiment: {
      ...experiment,
      scenarioId: "5ce0",
      metricIds: ["3e7a", "1a7e"],
      execution: { ...experiment.execution, objectiveMetricId: "3e7a" },
    },
    unsupported: [{ ...input.unsupported[0], reportedByMetricId: "1a7e" }],
  };

  test("resolves the scenario and metrics, issues stored IDs, and records what it resolved", async () => {
    const executeBrowserTool = vi.fn<BrowserToolExecutor>(async () => ({
      output: { status: "drafted", summary: "Drafted.", diagnostics: [] },
    }));
    const tool = createDraftExperimentTool({
      authorizeDraft: async () => {},
      executeBrowserTool,
      history,
    });
    const validated = await tool.input["~standard"].validate(written);
    expect(validated.issues).toBeUndefined();
    const result = await tool.run({
      data: (validated as { value: unknown }).value as never,
      toolCallId: "draft-1",
      log: {
        info: vi.fn<FlueLogger["info"]>(),
        warn: vi.fn<FlueLogger["warn"]>(),
        error: vi.fn<FlueLogger["error"]>(),
      },
    });
    const resolvedElementIds = {
      "5ce0": scenarioId,
      "3e7a": waitId,
      "1a7e": lateId,
    };
    expect(executeBrowserTool).toHaveBeenCalledWith({
      toolName: brunchTools.draftPetrinautExperiment,
      input: draftPetrinautExperimentInputSchema.parse({
        ...input,
        experiment: {
          ...experiment,
          scenarioId,
          metricIds: [waitId, lateId],
          execution: { ...experiment.execution, objectiveMetricId: waitId },
        },
        unsupported: [{ ...input.unsupported[0], reportedByMetricId: lateId }],
      }),
      toolCallId: "draft-1",
      signal: undefined,
      resolvedElementIds,
    });
    expect(result).toEqual({
      output: {
        brunchBrowserResult: true,
        output: { status: "drafted", summary: "Drafted.", diagnostics: [] },
        resolvedElementIds,
      },
      terminate: false,
    });
  });

  test("shows the model the draft's JSON Schema unchanged", () => {
    const tool = createDraftExperimentTool({
      authorizeDraft: async () => {},
      executeBrowserTool: async () => ({ output: null }),
      history,
    });
    expect(
      tool.input["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
    ).toEqual(
      draftPetrinautExperimentInputSchema["~standard"].jsonSchema.input({
        target: "draft-2020-12",
      }),
    );
  });
});
