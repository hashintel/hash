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
import { lintHirUserCode } from "./lint";
import { buildDynamicsContext, buildLambdaContext } from "./surface-context";

import type { Metric, Place, SDCPN, Transition } from "../types/sdcpn";

const place = (id: string, name: string, colorId: string | null = null) =>
  ({ id, name, colorId, dynamicsEnabled: false, x: 0, y: 0 }) satisfies Place;

const metric = (name: string, code: string): Metric => ({
  id: `metric-${name}`,
  name,
  code,
});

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
    places: [place("a", "A"), place("b", "B")],
    parameters: [
      {
        id: "scale",
        name: "Scale",
        variableName: "scale",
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
        "Scaled share",
        "const { Share } = metrics; return Share * parameters.scale;",
      ),
    ],
  });

  it("gives a metric the value of the metrics it reads, through any depth", () => {
    const { metrics } = compilePetrinautModel({ sdcpn: counted }).run({
      initialMarking: { a: 3, b: 9 },
      metrics: ["Total", "Share", "Scaled share"],
      maxSteps: 0,
    });
    expect(metrics).toEqual({ Total: 12, Share: 0.25, "Scaled share": 0.5 });
  });

  it("reports a metric that reads itself through another, at the read", () => {
    const circular = net({
      places: [place("a", "A")],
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
      places: [place("a", "A")],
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
        places: [place("in", "In"), place("out", "Out")],
        transitions: [
          transition({
            id: "move",
            inputArcs: [{ placeId: "in", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "out", weight: 1 }],
            lambdaCode: "return metrics.Filled < 3;",
          }),
        ],
        metrics: [filled],
      }),
    });
    const lambda = model.hirArtifacts.lambdas.move;
    expect(lambda?.placeNames).toEqual(["Out"]);
    expect(lambda?.readsNoInputTokens).toBe(true);

    const result = model.run({
      initialMarking: { in: 20, out: 0 },
      maxSteps: 10,
      dt: 1,
      seed: 1,
    });
    // One firing a step while fewer than three tokens have arrived.
    expect(result.finalPlaceTokenCounts).toMatchObject({ in: 17, out: 3 });
  });

  it("gives a kernel the value at the instant the transition fires", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("in", "In"), place("out", "Out", "sized")],
        types: [
          {
            id: "sized",
            name: "Sized",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ elementId: "size", name: "size", type: "real" }],
          },
        ],
        transitions: [
          transition({
            id: "move",
            inputArcs: [{ placeId: "in", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "out", weight: 1 }],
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
    expect(model.hirArtifacts.kernels.move?.placeNames).toEqual(["In"]);

    const { metrics } = model.run({
      initialMarking: { in: 5, out: [] },
      metrics: ["Sizes"],
      maxSteps: 2,
      dt: 1,
      seed: 1,
    });
    // The first token is made with five waiting, the second with four.
    expect(metrics.Sizes).toBe(9);
  });

  /** `In` drains into `Out` while fewer than three tokens have arrived. */
  const gated = net({
    places: [place("in", "In"), place("out", "Out")],
    transitions: [
      transition({
        id: "move",
        inputArcs: [{ placeId: "in", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "out", weight: 1 }],
        lambdaCode: "return metrics.Filled < 3;",
      }),
    ],
    metrics: [filled],
  });

  it("gives the same value in a Monte Carlo run", () => {
    const simulator = createMonteCarloSimulator({
      sdcpn: gated,
      initialMarking: { in: 20, out: 0 },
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
        in: 17,
        out: 3,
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
          initialMarking: { in: 20, out: 0 },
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
    expect(placeCounts[layout.placeIndexById.get("out")!]).toBe(3);
    expect(placeCounts[layout.placeIndexById.get("in")!]).toBe(17);
  });

  it("checks the name of a metric a lambda reads", () => {
    const sdcpn = net({
      places: [place("in", "In")],
      transitions: [
        transition({
          id: "move",
          inputArcs: [{ placeId: "in", weight: 1, type: "standard" }],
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
          id: "sized",
          name: "Sized",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ elementId: "size", name: "size", type: "real" }],
        },
      ],
      metrics: [remaining],
    });
    const context = buildDynamicsContext(sdcpn, { colorId: "sized", arity: 1 });
    expect(
      lintHirUserCode("return { size: metrics.Remaining };", context!)
        .diagnostics[0]?.message,
    ).toMatch(/^Metrics are not available in a differential equation/u);
  });
});
