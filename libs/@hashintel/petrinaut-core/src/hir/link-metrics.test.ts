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

const place = (id: string, colorId: string | null = null) =>
  ({ id, colorId, dynamicsEnabled: false, x: 0, y: 0 }) satisfies Place;

const metric = (id: string, code: string): Metric => ({ id, code });

const transition = (
  overrides: Partial<Transition> & Pick<Transition, "id">,
): Transition => ({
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

describe("metrics read by id", () => {
  const counted = net({
    places: [place("A"), place("B")],
    parameters: [
      {
        id: "scale",
        name: "Scale",
        type: "real",
        defaultValue: "2",
      },
    ],
    metrics: [
      // Listed before the metric it reads: the order of the list is free.
      metric(
        "share",
        'return metrics.total === 0 ? 0 : state.places.A.count / metrics["total"];',
      ),
      metric("total", "return state.places.A.count + state.places.B.count;"),
      metric(
        "scaled_share",
        "const { share } = metrics; return share * parameters.scale;",
      ),
    ],
  });

  it("gives a metric the value of the metrics it reads, through any depth", () => {
    const { metrics } = compilePetrinautModel({ sdcpn: counted }).run({
      initialMarking: { A: 3, B: 9 },
      metrics: ["total", "share", "scaled_share"],
      maxSteps: 0,
    });
    expect(metrics).toEqual({ total: 12, share: 0.25, scaled_share: 0.5 });
  });

  it("reports a metric that reads itself through another, at the read", () => {
    const circular = net({
      places: [place("A")],
      metrics: [
        metric("first", "return metrics.second + 1;"),
        metric("second", "return metrics.first + state.places.A.count;"),
        metric("alone", "return metrics.alone;"),
      ],
    });
    expect(messagesOf(circular)).toEqual([
      "Metric `second` reads itself, through `first`.",
      "Metric `first` reads itself, through `second`.",
      "Metric `alone` reads itself.",
    ]);
  });

  it("reports a metric that does not exist, and one that does not compile", () => {
    const broken = net({
      places: [place("A")],
      metrics: [
        metric("reader", "return metrics.missing;"),
        metric("wrong", "return state.places.Nowhere.count;"),
        metric("trusting", "return metrics.wrong;"),
      ],
    });
    const messages = messagesOf(broken);
    expect(messages[0]).toBe("Unknown metric `missing`.");
    expect(messages.at(-1)).toMatch(/^Metric `wrong` does not compile: /u);
  });
});

describe("metrics read by a transition", () => {
  const filled = metric("filled", "return state.places.Out.count;");
  const remaining = metric("remaining", "return state.places.In.count;");

  it("gives a lambda the value at the instant it is evaluated", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("In"), place("Out")],
        transitions: [
          transition({
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            lambdaCode: "return metrics.filled < 3;",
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

  it("gives a kernel the value at the instant the transition fires", () => {
    const model = compilePetrinautModel({
      sdcpn: net({
        places: [place("In"), place("Out", "Sized")],
        types: [
          {
            id: "Sized",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "size", type: "real" }],
          },
        ],
        transitions: [
          transition({
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            transitionKernelCode:
              "return { Out: [{ size: metrics.remaining }] };",
          }),
        ],
        metrics: [
          remaining,
          metric(
            "sizes",
            "return state.places.Out.tokens.reduce((sum, token) => sum + token.size, 0);",
          ),
        ],
      }),
    });
    expect(model.hirArtifacts.kernels.Move?.placeNames).toEqual(["In"]);

    const { metrics } = model.run({
      initialMarking: { In: 5, Out: [] },
      metrics: ["sizes"],
      maxSteps: 2,
      dt: 1,
      seed: 1,
    });
    // The first token is made with five waiting, the second with four.
    expect(metrics.sizes).toBe(9);
  });

  /** `In` drains into `Out` while fewer than three tokens have arrived. */
  const gated = net({
    places: [place("In"), place("Out")],
    transitions: [
      transition({
        id: "Move",
        inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Out", weight: 1 }],
        lambdaCode: "return metrics.filled < 3;",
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
    expect(messages("return metrics.remaining > 0;")).toEqual([]);
    expect(messages("return metrics.gone > 0;")).toEqual([
      "Unknown metric `gone`.",
    ]);
  });

  it("gives a differential equation no metrics", () => {
    const sdcpn = net({
      types: [
        {
          id: "Sized",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [{ id: "size", type: "real" }],
        },
      ],
      metrics: [remaining],
    });
    const context = buildDynamicsContext(sdcpn, { colorId: "Sized", arity: 1 });
    expect(
      lintHirUserCode("return { size: metrics.remaining };", context!)
        .diagnostics[0]?.message,
    ).toMatch(/^Metrics are not available in a differential equation/u);
  });
});
