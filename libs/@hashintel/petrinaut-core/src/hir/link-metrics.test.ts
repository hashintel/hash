import { describe, expect, it } from "vitest";

import { compilePetrinautModel } from "../simulation/compiled-model";
import { createTraceRecorder } from "../simulation/event-trace/worker/trace-recorder";
import {
  createEngineFrameLayout,
  readEngineFrame,
} from "../simulation/frames/internal-frame";
import { createMonteCarloSimulator } from "../simulation/monte-carlo/monte-carlo-simulator";
import { createAdaptiveStepper } from "../simulation/steppers/adaptive-stepper";
import { compileHirArtifacts } from "./compile";
import { createMetricLinkBudget, linkMetricReads } from "./link-metrics";
import { lintHirUserCode } from "./lint";
import { lowerTypeScriptToHir } from "./lower-typescript";
import {
  buildDynamicsContext,
  buildLambdaContext,
  buildMetricContext,
} from "./surface-context";

import type { Metric, Place, SDCPN, Transition } from "../types/sdcpn";

// Each fixture is named as its id is written, so one word says both.
const place = (id: string, colorId: string | null = null) =>
  ({
    id,
    name: id,
    colorId,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  }) satisfies Place;

const metric = (id: string, code: string): Metric => ({ id, name: id, code });

const transition = (
  overrides: Partial<Transition> & Pick<Transition, "id">,
): Transition => ({
  name: overrides.id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...overrides,
});

const net = (overrides: Partial<SDCPN>): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const messagesOf = (sdcpn: SDCPN): string[] =>
  compileHirArtifacts(sdcpn).failures.flatMap((failure) =>
    failure.diagnostics.map((diagnostic) => diagnostic.message),
  );

describe("metrics read by name", () => {
  const counted = net({
    places: [place("A"), place("B")],
    parameters: [
      {
        id: "scale",
        name: "scale",
        type: "real",
        defaultValue: "2",
      },
    ],
    metrics: [
      // Listed before the metric it reads: the order of the list is free.
      metric(
        "Share",
        'return metrics.Total === 0 ? 0 : state.places.A.count / metrics["Total"];',
      ),
      metric("Total", "return state.places.A.count + state.places.B.count;"),
      metric(
        "ScaledShare",
        "const { Share } = metrics; return Share * parameters.scale;",
      ),
    ],
  });

  it("gives a metric the value of the metrics it reads, through any depth", () => {
    const { metrics } = compilePetrinautModel({ sdcpn: counted }).run({
      initialMarking: { A: 3, B: 9 },
      metrics: ["Total", "Share", "ScaledShare"],
      maxSteps: 0,
    });
    expect(metrics).toEqual({ Total: 12, Share: 0.25, ScaledShare: 0.5 });
  });

  it("reports a metric that reads itself through another, at the read", () => {
    const circular = net({
      places: [place("A")],
      metrics: [
        metric("First", "return metrics.Second + 1;"),
        metric("Second", "return metrics.First + state.places.A.count;"),
        metric("Alone", "return metrics.Alone;"),
      ],
    });
    expect(messagesOf(circular)).toEqual([
      "Metric `Second` reads itself, through `First`.",
      "Metric `First` reads itself, through `Second`.",
      "Metric `Alone` reads itself.",
    ]);
  });

  it("reports a metric that does not exist, and one that does not compile", () => {
    const broken = net({
      places: [place("A")],
      metrics: [
        metric("Reader", "return metrics.Missing;"),
        metric("Wrong", "return state.places.Nowhere.count;"),
        metric("Trusting", "return metrics.Wrong;"),
      ],
    });
    const messages = messagesOf(broken);
    expect(messages[0]).toBe("Unknown metric `Missing`.");
    expect(messages.at(-1)).toMatch(/^Metric `Wrong` does not compile: /u);
  });
});

describe("metrics read by a transition", () => {
  const filled = metric("Filled", "return state.places.Out.count;");
  const remaining = metric("Remaining", "return state.places.In.count;");

  it("gives a lambda the value at the instant it is evaluated", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("In"), place("Out")],
        transitions: [
          transition({
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            lambdaCode: "return metrics.Filled < 3;",
          }),
        ],
        metrics: [filled],
      }),
    });
    const lambda = model.hirArtifacts.lambdas.Move;
    expect(lambda?.placeNames).toEqual(["Out"]);
    expect(lambda?.readsNoInputTokens).toBe(true);

    const result = model.run({
      initialMarking: { In: 20, Out: 0 },
      maxSteps: 10,
      dt: 1,
      seed: 1,
    });
    // One firing a step while fewer than three tokens have arrived.
    expect(result.finalPlaceTokenCounts).toMatchObject({ In: 17, Out: 3 });
  });

  it("binds the places a metric reads by name, whatever their ids", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [
          { ...place("place-in"), name: "In" },
          { ...place("place-out"), name: "Out" },
        ],
        transitions: [
          transition({
            id: "transition-move",
            name: "Move",
            inputArcs: [{ placeId: "place-in", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "place-out", weight: 1 }],
            lambdaCode: "return metrics.Filled < 3;",
          }),
        ],
        metrics: [
          {
            id: "metric-filled",
            name: "Filled",
            code: "return state.places.Out.count;",
          },
        ],
      }),
    });
    expect(model.hirArtifacts.lambdas["transition-move"]?.placeNames).toEqual([
      "Out",
    ]);

    const result = model.run({
      initialMarking: { "place-in": 20, "place-out": 0 },
      maxSteps: 10,
      dt: 1,
      seed: 1,
    });
    expect(result.finalPlaceTokenCounts).toMatchObject({
      "place-in": 17,
      "place-out": 3,
    });
  });

  it("gives a kernel the value at the instant the transition fires", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("In"), place("Out", "Sized")],
        types: [
          {
            id: "Sized",
            name: "Sized",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "size", name: "size", type: "real" }],
          },
        ],
        transitions: [
          transition({
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            transitionKernelCode:
              "return { Out: [{ size: metrics.Remaining }] };",
          }),
        ],
        metrics: [
          remaining,
          metric(
            "Sizes",
            "return state.places.Out.tokens.reduce((sum, token) => sum + token.size, 0);",
          ),
        ],
      }),
    });
    expect(model.hirArtifacts.kernels.Move?.placeNames).toEqual(["In"]);

    const { metrics } = model.run({
      initialMarking: { In: 5, Out: [] },
      metrics: ["Sizes"],
      maxSteps: 2,
      dt: 1,
      seed: 1,
    });
    // The first token is made with five waiting, the second with four.
    expect(metrics.Sizes).toBe(9);
  });

  it("keeps the input of a lambda and of a kernel that name it `state`", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("In", "Sized"), place("Out", "Sized")],
        types: [
          {
            id: "Sized",
            name: "Sized",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "size", name: "size", type: "real" }],
          },
        ],
        transitions: [
          transition({
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            // Three things are called `state` here: the token of the
            // callback, the input of the function, and the frame `Filled`
            // reads.
            lambdaCode:
              "export default Lambda((state, parameters) => metrics.Filled < 3 && state.In.map((state) => state.size)[0] > 1);",
            transitionKernelCode:
              "export default TransitionKernel((state, parameters) => ({ Out: [{ size: state.In[0].size + metrics.Filled }] }));",
          }),
        ],
        metrics: [
          filled,
          metric(
            "Sizes",
            "return state.places.Out.tokens.reduce((sum, token) => sum + token.size, 0);",
          ),
        ],
      }),
    });

    const result = model.run({
      initialMarking: {
        In: Array.from({ length: 5 }, () => ({ size: 2 })),
        Out: [],
      },
      metrics: ["Sizes"],
      maxSteps: 10,
      dt: 1,
      seed: 1,
    });
    // Three tokens move, each two larger than the count it arrives to.
    expect(result.finalPlaceTokenCounts).toMatchObject({ In: 2, Out: 3 });
    expect(result.metrics.Sizes).toBe(9);
  });

  /** `In` drains into `Out` while fewer than three tokens have arrived. */
  const gated = net({
    places: [place("In"), place("Out")],
    transitions: [
      transition({
        id: "Move",
        inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Out", weight: 1 }],
        lambdaCode: "return metrics.Filled < 3;",
      }),
    ],
    metrics: [filled],
  });

  it("gives the same value in a Monte Carlo run", () => {
    const simulator = createMonteCarloSimulator({
      sdcpn: gated,
      initialMarking: { In: 20, Out: 0 },
      parameterValues: {},
      seed: 3,
      dt: 1,
      maxTime: 10,
      runCount: 2,
      hirArtifacts: compileHirArtifacts(gated).artifacts,
    });
    simulator.runUntilComplete();
    for (const run of [0, 1]) {
      expect(simulator.getRunSnapshot(run).placeTokenCounts).toMatchObject({
        In: 17,
        Out: 3,
      });
    }
  });

  it("gives the same value in an event-driven run", () => {
    const recorder = createTraceRecorder(
      createAdaptiveStepper(
        {
          sdcpn: gated,
          hirArtifacts: compileHirArtifacts(gated, undefined, {
            includeHir: true,
          }).artifacts,
          initialMarking: { In: 20, Out: 0 },
          parameterValues: {},
          seed: 1,
          maxTime: 5,
        },
        { tolerance: 1e-6 },
      ),
    );
    let frame = recorder.initialEvent.frame;
    for (let step = 0; step < 1000; step++) {
      const { event, completion, error } = recorder.next();
      expect(error).toBeNull();
      frame = event?.frame ?? frame;
      if (completion !== null) {
        break;
      }
    }
    const layout = createEngineFrameLayout(gated);
    const { placeCounts } = readEngineFrame(layout, frame);
    expect(placeCounts[layout.placeIndexById.get("Out")!]).toBe(3);
    expect(placeCounts[layout.placeIndexById.get("In")!]).toBe(17);
  });

  it("checks the name of a metric a lambda reads", () => {
    const sdcpn = net({
      places: [place("In")],
      transitions: [
        transition({
          id: "Move",
          inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
        }),
      ],
      metrics: [remaining],
    });
    const context = buildLambdaContext(sdcpn, sdcpn.transitions[0]!);
    const messages = (code: string) =>
      lintHirUserCode(code, context)
        .diagnostics.filter((diagnostic) => diagnostic.severity === "error")
        .map((diagnostic) => diagnostic.message);
    expect(messages("return metrics.Remaining > 0;")).toEqual([]);
    expect(messages("return metrics.Gone > 0;")).toEqual([
      "Unknown metric `Gone`.",
    ]);
  });

  it("gives a differential equation no metrics", () => {
    const sdcpn = net({
      types: [
        {
          id: "Sized",
          name: "Sized",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ id: "size", name: "size", type: "real" }],
        },
      ],
      metrics: [remaining],
    });
    const context = buildDynamicsContext(sdcpn, { colorId: "Sized", arity: 1 });
    expect(
      lintHirUserCode("return { size: metrics.Remaining };", context!)
        .diagnostics[0]?.message,
    ).toMatch(/^Metrics are not available in a differential equation/u);
  });
});

describe("metric bodies bound within a budget", () => {
  const contextOf = (totalCode: string) =>
    buildMetricContext(
      net({ places: [place("A")], metrics: [metric("Total", totalCode)] }),
    );
  const context = contextOf("return state.places.A.count + 1;");
  const reader = () => {
    const lowered = lowerTypeScriptToHir("return metrics.Total * 2;", "metric");
    if (!lowered.ok) {
      throw new Error(lowered.diagnostics[0]?.message);
    }
    return lowered.fn;
  };

  /** What linking the reader binds: the smallest budget that links it. */
  const boundSize = (within = context): number => {
    for (let size = 1; size < 100; size++) {
      if (linkMetricReads(reader(), within, createMetricLinkBudget(size)).ok) {
        return size;
      }
    }
    throw new Error("The reader does not link within a budget of 100");
  };

  it("takes what a function binds out of the budget", () => {
    // Enough for one reader and one short of a second.
    const budget = createMetricLinkBudget(2 * boundSize() - 1);
    expect(linkMetricReads(reader(), context, budget).ok).toBe(true);
    expect(linkMetricReads(reader(), context, budget).ok).toBe(false);
  });

  it("sizes a text by its length", () => {
    const sizeWith = (text: string) =>
      boundSize(contextOf(`return "${text}" === "b" ? 1 : 0;`));
    expect(sizeWith("a".repeat(40)) - sizeWith("a")).toBe(39);
  });

  it("binds nothing more once a function was refused", () => {
    const budget = createMetricLinkBudget(boundSize() - 1);
    expect(linkMetricReads(reader(), context, budget).ok).toBe(false);
    // A budget that is spent refuses a reader it had room for.
    const small = lowerTypeScriptToHir("return metrics.Total;", "metric");
    expect(small.ok && linkMetricReads(small.fn, context, budget).ok).toBe(
      false,
    );
  });

  it("reports a function that would bind more than the budget has left, at its first read", () => {
    const budget = createMetricLinkBudget(boundSize() - 1);
    expect(linkMetricReads(reader(), context, budget)).toEqual({
      ok: false,
      diagnostics: [
        {
          code: "hir:metric-read",
          message:
            "Each reader of a metric compiles its own copy of it, and this net has more of those copies than one net may compile.",
          severity: "error",
          span: { start: "return ".length, length: "metrics.Total".length },
        },
      ],
    });
  });
});
