/* eslint-disable no-param-reassign -- buffer-ABI kernel mocks write into the
   staging views they receive */
import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir";
import { instantiateHirBufferKernel } from "../../hir-runtime";
import { StringPool } from "../../tokens/string-pool";
import { formatUuid, parseUuid, toUuid } from "../../tokens/uuid";
import { createEngineFrameLayout } from "../frames/internal-frame";
import {
  decodeTokenBlock,
  makeTestFrame,
  type TestFrame,
} from "../frames/internal-frame.test-helpers";
import { makeCompiledTransition } from "./compiled-transition.test-helpers";
import { computePossibleTransition as computePossibleTransitionImpl } from "./compute-possible-transition";
import { nextRandom } from "./seeded-rng";

import type {
  HirCompiledBufferKernel,
  HirCompiledBufferLambda,
} from "../../hir-runtime";
import type { Color, Place, SDCPN, Transition } from "../../types/sdcpn";
import type { SimulationInstance } from "./types";

const type1: Color = {
  id: "Type1",
  iconSlug: "circle",
  displayColor: "#FF0000",
  elements: [{ id: "x", type: "real" }],
};

/**
 * A rate high enough that exp(-rate * dt) is 0 for any test dt — the
 * stochastic firing test then passes for every possible RNG draw.
 */
const CERTAIN_FIRING_RATE = 1e9;

const transitionState = (timeSinceLastFiringMs = 1.0) => ({
  timeSinceLastFiringMs,
  firedInThisFrame: false,
  firingCount: 0,
});

function makePlace(id: string, colorId: string | null): Place {
  return {
    id,
    colorId,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  };
}

function makeTransition(
  transition: Pick<Transition, "id" | "inputArcs" | "outputArcs"> &
    Partial<Omit<Transition, "id" | "inputArcs" | "outputArcs">>,
): Transition {
  return {
    lambdaType: "stochastic",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    ...transition,
  };
}

const makeMiniSdcpn = (
  places: Place[],
  types: Color[],
  transition: Transition,
): SDCPN => ({
  types,
  differentialEquations: [],
  parameters: [],
  places,
  transitions: [transition],
});

/** Compiles a transition's kernel code to a real buffer program and
 * instantiates it against `stringPool`. */
function compileKernelFn({
  places,
  types,
  transition,
  stringPool,
}: {
  places: Place[];
  types: Color[];
  transition: Transition;
  stringPool: StringPool;
}): HirCompiledBufferKernel {
  const { artifacts, failures } = compileHirArtifacts(
    makeMiniSdcpn(places, types, { ...transition, lambdaCode: "" }),
  );
  expect(failures).toEqual([]);
  return instantiateHirBufferKernel(
    artifacts.kernels[transition.id]!.source,
    {},
    stringPool,
  );
}

function makeSimulation({
  places = [],
  transitions,
  types = [],
  lambdaFns,
  kernelFns,
  tokenIndependentLambdas,
}: {
  places?: Place[];
  transitions: Transition[];
  types?: Color[];
  lambdaFns: ReadonlyMap<string, HirCompiledBufferLambda>;
  kernelFns?: ReadonlyMap<string, HirCompiledBufferKernel | null>;
  /** Transitions whose mock lambda is marked token-independent. */
  tokenIndependentLambdas?: ReadonlySet<string>;
}): SimulationInstance {
  const frameLayout = createEngineFrameLayout({
    places,
    transitions,
    types,
  });

  return {
    places: new Map(places.map((place) => [place.id, place])),
    transitions: new Map(
      transitions.map((transition) => [transition.id, transition]),
    ),
    types: new Map(types.map((type) => [type.id, type])),
    differentialEquationFns: new Map(),
    compiledItemKeys: new Map(),
    compiledTransitions: new Map(
      transitions.map((transition) => {
        const lambdaFn = lambdaFns.get(transition.id);
        if (!lambdaFn) {
          throw new Error(`Missing compiled lambda for ${transition.id}`);
        }
        return [
          transition.id,
          makeCompiledTransition({
            transition,
            places,
            types,
            lambdaFn,
            lambdaReadsNoInputTokens:
              tokenIndependentLambdas?.has(transition.id) ?? false,
            kernelFn: kernelFns?.get(transition.id) ?? null,
          }),
        ];
      }),
    ),
    parameterValues: {},
    dt: 0.1,
    maxTime: null,
    currentTime: 0,
    rngState: 42,
    stringPool: new StringPool(),
    frameLayout,
    frames: [],
    currentFrameNumber: 0,
  };
}

/**
 * Test convenience over the engine call: flattens the result back to the
 * pre-`firing` shape (`null` when nothing fired), which most assertions here
 * consume. The RNG state consumed by a non-firing evaluation is advanced by
 * the caller where it matters (see the firing-statistics tests).
 */
function computePossibleTransition(
  frame: TestFrame,
  simulation: SimulationInstance,
  transitionId: string,
  rngState: number,
) {
  const { firing, newRngState } = computePossibleTransitionImpl(
    frame,
    { ...simulation, frameLayout: frame.layout },
    transitionId,
    rngState,
  );
  return firing === null ? null : { ...firing, newRngState };
}

describe("computePossibleTransition", () => {
  it("returns null when transition is not enabled due to insufficient tokens", () => {
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [{ placeId: "Place1", weight: 2, type: "standard" }],
      outputArcs: [],
    });
    const simulation = makeSimulation({
      transitions: [transition],
      lambdaFns: new Map([["Transition1", () => 1.0]]),
    });
    const frame = makeTestFrame({
      places: {
        Place1: { elements: type1.elements, tokens: [{ x: 1.0 }] },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    expect(
      computePossibleTransition(frame, simulation, "Transition1", 42),
    ).toBeNull();
  });

  it("returns null when inhibitor arc condition is not met", () => {
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [{ placeId: "Place1", weight: 2, type: "inhibitor" }],
      outputArcs: [],
    });
    const simulation = makeSimulation({
      transitions: [transition],
      lambdaFns: new Map([["Transition1", () => 1.0]]),
    });
    const frame = makeTestFrame({
      places: {
        Place1: { count: 2 },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    expect(
      computePossibleTransition(frame, simulation, "Transition1", 42),
    ).toBeNull();
  });

  it("does not consume tokens from inhibitor arc when transition fires", () => {
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [
        { placeId: "Source", weight: 1, type: "standard" },
        { placeId: "Guard", weight: 1, type: "inhibitor" },
      ],
      outputArcs: [{ placeId: "Target", weight: 1 }],
    });
    const simulation = makeSimulation({
      places: [
        makePlace("Source", "Type1"),
        makePlace("Guard", null),
        makePlace("Target", "Type1"),
      ],
      transitions: [transition],
      types: [type1],
      lambdaFns: new Map([["Transition1", () => CERTAIN_FIRING_RATE]]),
      kernelFns: new Map<string, HirCompiledBufferKernel>([
        [
          "Transition1",
          (_f64, _u64, _u8, _placeBases, _indices, outF64) => {
            outF64[0] = 5.0;
          },
        ],
      ]),
    });
    const frame = makeTestFrame({
      places: {
        Source: { elements: type1.elements, tokens: [{ x: 3.0 }] },
        Guard: { count: 0 },
        Target: { elements: type1.elements, tokens: [] },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    const result = computePossibleTransition(
      frame,
      simulation,
      "Transition1",
      42,
    );

    expect(result).not.toBeNull();
    expect(result!.remove).toHaveProperty("Source");
    expect(result!.remove).not.toHaveProperty("Guard");
    expect(
      result!.add.Target!.map((block) =>
        decodeTokenBlock(type1.elements, block),
      ),
    ).toEqual([{ x: 5 }]);
  });

  it("passes read arc tokens to lambda and kernel without consuming them", () => {
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [
        { placeId: "Source", weight: 1, type: "standard" },
        { placeId: "Guard", weight: 1, type: "read" },
      ],
      outputArcs: [{ placeId: "Target", weight: 1 }],
      lambdaType: "predicate",
    });
    // Type1 tokens are a single f64 (x) — stride 8 bytes.
    let lambdaSeen: { source: number; guard: number } | null = null;
    const simulation = makeSimulation({
      places: [
        makePlace("Source", "Type1"),
        makePlace("Guard", "Type1"),
        makePlace("Target", "Type1"),
      ],
      transitions: [transition],
      types: [type1],
      lambdaFns: new Map<string, HirCompiledBufferLambda>([
        [
          "Transition1",
          (f64, _u64, _u8, placeBases, indices) => {
            lambdaSeen = {
              source: f64[(placeBases[0]! + indices[0]! * 8) / 8]!,
              guard: f64[(placeBases[1]! + indices[1]! * 8) / 8]!,
            };
            return true;
          },
        ],
      ]),
      kernelFns: new Map<string, HirCompiledBufferKernel>([
        [
          "Transition1",
          (f64, _u64, _u8, placeBases, indices, outF64) => {
            // Forward the read arc (Guard) token's x to the output.
            outF64[0] = f64[(placeBases[1]! + indices[1]! * 8) / 8]!;
          },
        ],
      ]),
    });
    const frame = makeTestFrame({
      places: {
        Source: { elements: type1.elements, tokens: [{ x: 3.0 }] },
        Guard: { elements: type1.elements, tokens: [{ x: 7.0 }] },
        Target: { elements: type1.elements, tokens: [] },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    const result = computePossibleTransition(
      frame,
      simulation,
      "Transition1",
      42,
    );

    expect(result).not.toBeNull();
    expect(lambdaSeen).toEqual({ source: 3.0, guard: 7.0 });
    expect(result!.remove).toEqual({ Source: new Set([0]) });
    expect(Object.keys(result!.add)).toEqual(["Target"]);
    expect(
      result!.add.Target!.map((block) =>
        decodeTokenBlock(type1.elements, block),
      ),
    ).toEqual([{ x: 7 }]);
  });

  it("returns token combinations when transition is enabled and fires", () => {
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [{ placeId: "Place1", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Place2", weight: 1 }],
    });
    const simulation = makeSimulation({
      places: [makePlace("Place1", "Type1"), makePlace("Place2", "Type1")],
      transitions: [transition],
      types: [type1],
      lambdaFns: new Map([["Transition1", () => CERTAIN_FIRING_RATE]]),
      kernelFns: new Map<string, HirCompiledBufferKernel>([
        [
          "Transition1",
          (_f64, _u64, _u8, _placeBases, _indices, outF64) => {
            outF64[0] = 2.0;
          },
        ],
      ]),
    });
    const frame = makeTestFrame({
      places: {
        Place1: { elements: type1.elements, tokens: [{ x: 1.0 }, { x: 1.5 }] },
        Place2: { elements: type1.elements, tokens: [] },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    const result = computePossibleTransition(
      frame,
      simulation,
      "Transition1",
      42,
    );

    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      remove: { Place1: new Set([0]) },
    });
    expect(
      result!.add.Place2!.map((block) =>
        decodeTokenBlock(type1.elements, block),
      ),
    ).toEqual([{ x: 2 }]);
    expect(result?.newRngState).toBeTypeOf("number");
  });

  describe("stochastic firing statistics", () => {
    /**
     * A source transition (no inputs) with a constant rate, evaluated over
     * many frames by chaining the returned RNG state. The frame is reused
     * unchanged: firing must depend only on the rate and the frame's dt.
     */
    const countFirings = ({
      rate,
      dt,
      frames,
    }: {
      rate: number;
      dt: number;
      frames: number;
    }): number => {
      const transition = makeTransition({
        id: "Transition1",
        inputArcs: [],
        outputArcs: [{ placeId: "Place1", weight: 1 }],
      });
      const simulation = {
        ...makeSimulation({
          places: [makePlace("Place1", null)],
          transitions: [transition],
          lambdaFns: new Map([["Transition1", () => rate]]),
        }),
        dt,
      };
      const frame = makeTestFrame({
        places: { Place1: { count: 0 } },
        transitions: { Transition1: transitionState() },
      });

      let fired = 0;
      let rngState = 42;
      for (let index = 0; index < frames; index++) {
        const result = computePossibleTransition(
          frame,
          simulation,
          "Transition1",
          rngState,
        );
        if (result !== null) {
          fired += 1;
          rngState = result.newRngState;
        } else {
          // A non-firing evaluation still consumed one draw.
          [, rngState] = nextRandom(rngState);
        }
      }
      return fired;
    };

    it.each([
      { rate: 2.0, dt: 0.1 },
      { rate: 2.0, dt: 0.02 },
      { rate: 0.2, dt: 0.1 },
    ])(
      "fires with per-frame probability 1 - e^(-rate * dt) (rate $rate, dt $dt)",
      ({ rate, dt }) => {
        const frames = 4000;
        const fired = countFirings({ rate, dt, frames });

        const perFrame = 1 - Math.exp(-rate * dt);
        const expected = frames * perFrame;
        // 4 standard deviations of the binomial count: loose enough to be
        // seed-stable, tight enough to reject the elapsed-time-CDF sampler,
        // which fires several times more often at these rates.
        const tolerance = 4 * Math.sqrt(frames * perFrame * (1 - perFrame));

        expect(Math.abs(fired - expected)).toBeLessThanOrEqual(tolerance);
      },
    );

    it("keeps the firing rate independent of the time since the last firing", () => {
      const transition = makeTransition({
        id: "Transition1",
        inputArcs: [],
        outputArcs: [{ placeId: "Place1", weight: 1 }],
      });
      const simulation = makeSimulation({
        places: [makePlace("Place1", null)],
        transitions: [transition],
        lambdaFns: new Map([["Transition1", () => 0.5]]),
      });

      // Identical rng state and rate: an idle spell must not raise the
      // firing probability.
      const results = [0, 100].map((timeSinceLastFiringMs) => {
        const frame = makeTestFrame({
          places: { Place1: { count: 0 } },
          transitions: { Transition1: transitionState(timeSinceLastFiringMs) },
        });
        return computePossibleTransition(frame, simulation, "Transition1", 42);
      });

      expect(results[0] === null).toBe(results[1] === null);
    });
  });

  describe("predicate lambdas", () => {
    const makePredicateSimulation = (guard: boolean) => {
      const transition = makeTransition({
        id: "Transition1",
        inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Target", weight: 1 }],
        lambdaType: "predicate",
      });
      return makeSimulation({
        places: [makePlace("Source", "Type1"), makePlace("Target", "Type1")],
        transitions: [transition],
        types: [type1],
        lambdaFns: new Map<string, HirCompiledBufferLambda>([
          ["Transition1", () => guard],
        ]),
        kernelFns: new Map<string, HirCompiledBufferKernel>([
          [
            "Transition1",
            (_f64, _u64, _u8, _placeBases, _indices, outF64) => {
              outF64[0] = 2.0;
            },
          ],
        ]),
      });
    };

    const makePredicateFrame = (timeSinceLastFiringMs: number) =>
      makeTestFrame({
        places: {
          Source: { elements: type1.elements, tokens: [{ x: 1.0 }] },
          Target: { elements: type1.elements, tokens: [] },
        },
        transitions: {
          Transition1: transitionState(timeSinceLastFiringMs),
        },
      });

    it("fires a true guard when timeSinceLastFiringMs is 0 (first frame, or the frame right after a firing)", () => {
      // Regression: true guards used to map to an Infinity rate whose firing
      // test computed exp(-(Infinity * 0)) = exp(NaN), silently blocking
      // firing on the first frame and on consecutive frames.
      const result = computePossibleTransition(
        makePredicateFrame(0),
        makePredicateSimulation(true),
        "Transition1",
        42,
      );

      expect(result).not.toBeNull();
      expect(result).toMatchObject({ remove: { Source: new Set([0]) } });
    });

    it("does not fire a false guard regardless of elapsed time", () => {
      for (const timeSinceLastFiringMs of [0, 1.0]) {
        expect(
          computePossibleTransition(
            makePredicateFrame(timeSinceLastFiringMs),
            makePredicateSimulation(false),
            "Transition1",
            42,
          ),
        ).toBeNull();
      }
    });
  });

  it("reads typed input tokens and encodes typed output tokens", () => {
    const typedColor: Color = {
      id: "Typed",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "amount", type: "real" },
        { id: "count", type: "integer" },
        { id: "active", type: "boolean" },
      ],
    };
    // Packed layout: amount(f64)@0, count(f64)@8, active(u8)@16 — stride 24.
    const transition = makeTransition({
      id: "Transition1",
      inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Target", weight: 1 }],
    });
    let lambdaSeen: unknown;
    const simulation = makeSimulation({
      places: [
        makePlace("Source", typedColor.id),
        makePlace("Target", typedColor.id),
      ],
      transitions: [transition],
      types: [typedColor],
      lambdaFns: new Map<string, HirCompiledBufferLambda>([
        [
          "Transition1",
          (f64, _u64, u8, placeBases, indices) => {
            const base = placeBases[0]! + indices[0]! * 24;
            lambdaSeen = {
              amount: f64[base / 8],
              count: Math.round(f64[(base + 8) / 8]!),
              active: u8[base + 16] !== 0,
            };
            return CERTAIN_FIRING_RATE;
          },
        ],
      ]),
      kernelFns: new Map<string, HirCompiledBufferKernel>([
        [
          "Transition1",
          (_f64, _u64, _u8, _placeBases, _indices, outF64, _outU64, outU8) => {
            outF64[0] = 2.5;
            outF64[1] = Math.round(3.6); // integer attributes are pre-rounded
            outU8[16] = 0;
          },
        ],
      ]),
    });
    const frame = makeTestFrame({
      places: {
        Source: {
          elements: typedColor.elements,
          tokens: [{ amount: 1.25, count: 3, active: true }],
        },
        Target: { elements: typedColor.elements, tokens: [] },
      },
      transitions: {
        Transition1: transitionState(),
      },
    });

    const result = computePossibleTransition(
      frame,
      simulation,
      "Transition1",
      42,
    );

    expect(lambdaSeen).toEqual({
      amount: 1.25,
      count: 3,
      active: true,
    });
    expect(result).toMatchObject({
      remove: { Source: new Set([0]) },
    });
    expect(
      result!.add.Target!.map((block) =>
        decodeTokenBlock(typedColor.elements, block),
      ),
    ).toEqual([{ amount: 2.5, count: 4, active: false }]);
  });

  describe("uuid kernel outputs", () => {
    const uuidColor: Color = {
      id: "UuidColor",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "id", type: "uuid" },
        { id: "x", type: "real" },
      ],
    };
    const uuidPlaces = [
      makePlace("Source", uuidColor.id),
      makePlace("Target", uuidColor.id),
    ];

    const makeUuidTransition = (transitionKernelCode: string) =>
      makeTransition({
        id: "Transition1",
        inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Target", weight: 1 }],
        transitionKernelCode,
      });

    const makeUuidSimulation = (kernelCode: string) => {
      const transition = makeUuidTransition(kernelCode);
      return makeSimulation({
        places: uuidPlaces,
        transitions: [transition],
        types: [uuidColor],
        lambdaFns: new Map([["Transition1", () => CERTAIN_FIRING_RATE]]),
        kernelFns: new Map([
          [
            "Transition1",
            compileKernelFn({
              places: uuidPlaces,
              types: [uuidColor],
              transition,
              stringPool: new StringPool(),
            }),
          ],
        ]),
      });
    };

    const inputUuid = parseUuid("0f9a3b5c-7d1e-4a2b-8c3d-4e5f6a7b8c9d");

    const makeUuidFrame = () =>
      makeTestFrame({
        places: {
          Source: {
            elements: uuidColor.elements,
            tokens: [{ id: inputUuid, x: 1.0 }],
          },
          Target: { elements: uuidColor.elements, tokens: [] },
        },
        transitions: { Transition1: transitionState() },
      });

    const firstAddedToken = (
      result: ReturnType<typeof computePossibleTransition>,
    ) => decodeTokenBlock(uuidColor.elements, result!.add.Target![0]!);

    it("auto-generates a v4 uuid deterministically per seed when omitted", () => {
      const simulation = makeUuidSimulation(
        `export default TransitionKernel(() => ({ Target: [{ x: 2.0 }] }));`,
      );

      const first = computePossibleTransition(
        makeUuidFrame(),
        simulation,
        "Transition1",
        42,
      );
      const second = computePossibleTransition(
        makeUuidFrame(),
        simulation,
        "Transition1",
        42,
      );
      const differentSeed = computePossibleTransition(
        makeUuidFrame(),
        simulation,
        "Transition1",
        43,
      );

      const generated = firstAddedToken(first).id as bigint;
      expect(generated).not.toBe(0n);
      expect(firstAddedToken(second).id).toBe(generated);
      expect(firstAddedToken(differentSeed).id).not.toBe(generated);
      // Version/variant bits of the auto-generated value.
      expect(formatUuid(generated)).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      // The auto-generation consumed RNG state beyond the firing draw.
      expect(first!.newRngState).not.toBe(nextRandom(42)[1]);
    });

    it("resolves the Uuid.generate() sentinel with the same seeded draw as omission", () => {
      const omitted = computePossibleTransition(
        makeUuidFrame(),
        makeUuidSimulation(
          `export default TransitionKernel(() => ({ Target: [{ x: 2.0 }] }));`,
        ),
        "Transition1",
        42,
      );
      const sentinel = computePossibleTransition(
        makeUuidFrame(),
        makeUuidSimulation(
          `export default TransitionKernel(() => ({ Target: [{ id: Uuid.generate(), x: 2.0 }] }));`,
        ),
        "Transition1",
        42,
      );

      expect(firstAddedToken(sentinel).id).toBe(firstAddedToken(omitted).id);
      expect(sentinel!.newRngState).toBe(omitted!.newRngState);
    });

    it("resolves Uuid.from(value) deterministically without consuming RNG", () => {
      const run = () =>
        computePossibleTransition(
          makeUuidFrame(),
          makeUuidSimulation(
            `export default TransitionKernel(() => ({ Target: [{ id: Uuid.from("order-1"), x: 2.0 }] }));`,
          ),
          "Transition1",
          42,
        );

      const first = run();
      const second = run();
      expect(firstAddedToken(first).id).toBe(toUuid("order-1"));
      expect(firstAddedToken(second).id).toBe(toUuid("order-1"));
      // Only the firing draw consumed RNG state.
      expect(first!.newRngState).toBe(nextRandom(42)[1]);
    });

    it("forwards an input token's uuid bigint unchanged", () => {
      const result = computePossibleTransition(
        makeUuidFrame(),
        makeUuidSimulation(
          `export default TransitionKernel((input) => ({ Target: [{ id: input.Source[0].id, x: 3.0 }] }));`,
        ),
        "Transition1",
        42,
      );

      expect(firstAddedToken(result)).toEqual({ id: inputUuid, x: 3.0 });
    });

    it("rejects a Distribution for a uuid element at compile time", () => {
      const { failures } = compileHirArtifacts(
        makeMiniSdcpn(
          uuidPlaces,
          [uuidColor],
          makeUuidTransition(
            `export default TransitionKernel(() => ({ Target: [{ id: Distribution.Uniform(0, 1), x: 2.0 }] }));`,
          ),
        ),
      );

      expect(
        failures.map((failure) => `${failure.itemType}:${failure.itemId}`),
      ).toEqual(["transition-kernel:Transition1"]);
      expect(
        failures[0]!.diagnostics.map((diagnostic) => diagnostic.message),
      ).toEqual(
        expect.arrayContaining([expect.stringMatching(/discrete \(uuid\)/)]),
      );
    });
  });

  describe("string kernel outputs", () => {
    const stringColor: Color = {
      id: "StringColor",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "label", type: "string" },
        { id: "x", type: "real" },
      ],
    };
    const stringPlaces = [
      makePlace("Source", stringColor.id),
      makePlace("Target", stringColor.id),
    ];

    const makeStringTransition = (transitionKernelCode: string) =>
      makeTransition({
        id: "Transition1",
        inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Target", weight: 1 }],
        transitionKernelCode,
      });

    const makeStringSetup = (kernelCode: string) => {
      const transition = makeStringTransition(kernelCode);
      const stringPool = new StringPool();
      const simulation = {
        ...makeSimulation({
          places: stringPlaces,
          transitions: [transition],
          types: [stringColor],
          lambdaFns: new Map([["Transition1", () => CERTAIN_FIRING_RATE]]),
          kernelFns: new Map([
            [
              "Transition1",
              compileKernelFn({
                places: stringPlaces,
                types: [stringColor],
                transition,
                stringPool,
              }),
            ],
          ]),
        }),
        stringPool,
      };
      const frame = makeTestFrame({
        places: {
          Source: {
            elements: stringColor.elements,
            tokens: [{ label: "order-1", x: 1.0 }],
          },
          Target: { elements: stringColor.elements, tokens: [] },
        },
        transitions: { Transition1: transitionState() },
        stringPool,
      });
      return { simulation, frame, stringPool };
    };

    const firstAddedToken = (
      result: ReturnType<typeof computePossibleTransition>,
      stringPool: StringPool,
    ) =>
      decodeTokenBlock(
        stringColor.elements,
        result!.add.Target![0]!,
        stringPool,
      );

    it("interns equal output strings once — identical buffer bytes for equal values", () => {
      const { simulation, frame, stringPool } = makeStringSetup(
        `export default TransitionKernel(() => ({ Target: [{ label: "shipped", x: 2.0 }] }));`,
      );

      const first = computePossibleTransition(
        frame,
        simulation,
        "Transition1",
        42,
      );
      expect(firstAddedToken(first, stringPool)).toEqual({
        label: "shipped",
        x: 2.0,
      });

      const second = computePossibleTransition(
        frame,
        simulation,
        "Transition1",
        42,
      );
      // Same output string → same pool ID → identical token bytes.
      expect(second!.add.Target![0]).toEqual(first!.add.Target![0]);
      // "" (pre-seeded) + "order-1" (input) + "shipped" — no duplicates.
      expect(stringPool.size).toBe(3);
    });

    it("forwards an input token's string unchanged and reuses its pool id", () => {
      const { simulation, frame, stringPool } = makeStringSetup(
        `export default TransitionKernel((input) => ({ Target: [{ label: input.Source[0].label, x: 3.0 }] }));`,
      );

      const result = computePossibleTransition(
        frame,
        simulation,
        "Transition1",
        42,
      );

      expect(firstAddedToken(result, stringPool)).toEqual({
        label: "order-1",
        x: 3.0,
      });
      // Forwarding did not create a new pool entry.
      expect(stringPool.size).toBe(2);
    });

    it("rejects omitted or non-string values for string elements at compile time", () => {
      // Omitting a string attribute is a compile failure (no "" default).
      const omitted = compileHirArtifacts(
        makeMiniSdcpn(
          stringPlaces,
          [stringColor],
          makeStringTransition(
            `export default TransitionKernel(() => ({ Target: [{ x: 2.0 }] }));`,
          ),
        ),
      );
      expect(
        omitted.failures.map(
          (failure) => `${failure.itemType}:${failure.itemId}`,
        ),
      ).toEqual(["transition-kernel:Transition1"]);
      expect(omitted.failures[0]!.diagnostics[0]!.message).toMatch(
        /missing the `label` attribute/,
      );

      // Numbers are not stringified implicitly either.
      const numeric = compileHirArtifacts(
        makeMiniSdcpn(
          stringPlaces,
          [stringColor],
          makeStringTransition(
            `export default TransitionKernel(() => ({ Target: [{ label: 42, x: 2.0 }] }));`,
          ),
        ),
      );
      expect(
        numeric.failures.map(
          (failure) => `${failure.itemType}:${failure.itemId}`,
        ),
      ).toEqual(["transition-kernel:Transition1"]);
      expect(numeric.failures[0]!.diagnostics[0]!.message).toMatch(
        /`label` is a string attribute/,
      );
    });

    it("rejects a Distribution for a string element at compile time", () => {
      const { failures } = compileHirArtifacts(
        makeMiniSdcpn(
          stringPlaces,
          [stringColor],
          makeStringTransition(
            `export default TransitionKernel(() => ({ Target: [{ label: Distribution.Uniform(0, 1), x: 2.0 }] }));`,
          ),
        ),
      );

      expect(
        failures.map((failure) => `${failure.itemType}:${failure.itemId}`),
      ).toEqual(["transition-kernel:Transition1"]);
      expect(
        failures[0]!.diagnostics.map((diagnostic) => diagnostic.message),
      ).toEqual(
        expect.arrayContaining([expect.stringMatching(/discrete \(string\)/)]),
      );
    });
  });
});

describe("token-independent lambdas", () => {
  const pool: Place = makePlace("Pool", "Type1");
  const fourTokens = {
    Pool: {
      elements: type1.elements,
      tokens: [{ x: 10 }, { x: 20 }, { x: 30 }, { x: 40 }],
    },
  };
  const pairTransition = makeTransition({
    id: "Transition1",
    inputArcs: [{ placeId: "Pool", weight: 2, type: "standard" }],
    outputArcs: [],
  });

  function makePairSimulation(
    lambdaFn: HirCompiledBufferLambda,
    tokenIndependent: boolean,
  ): SimulationInstance {
    return makeSimulation({
      places: [pool],
      types: [type1],
      transitions: [pairTransition],
      lambdaFns: new Map([["Transition1", lambdaFn]]),
      tokenIndependentLambdas: tokenIndependent
        ? new Set(["Transition1"])
        : new Set<string>(),
    });
  }

  it("evaluates the lambda once and consumes the first tokens", () => {
    let calls = 0;
    const simulation = makePairSimulation(() => {
      calls += 1;
      return CERTAIN_FIRING_RATE;
    }, true);
    const frame = makeTestFrame({
      places: fourTokens,
      transitions: { Transition1: transitionState() },
    });

    const result = computePossibleTransition(
      frame,
      simulation,
      "Transition1",
      42,
    );

    expect(calls).toBe(1);
    expect(result?.remove).toEqual({ Pool: new Set([0, 1]) });
  });

  it("skips the other five combinations a flagless lambda would examine", () => {
    // Rate 0 never fires: exp(0) = 1 > U1 for every draw, so the flagless
    // path examines all C(4,2) = 6 combinations while the flagged path
    // examines one — with identical outcomes.
    const runWith = (tokenIndependent: boolean) => {
      let calls = 0;
      const simulation = makePairSimulation(() => {
        calls += 1;
        return 0;
      }, tokenIndependent);
      const frame = makeTestFrame({
        places: fourTokens,
        transitions: { Transition1: transitionState() },
      });
      const { firing, newRngState } = computePossibleTransitionImpl(
        frame,
        { ...simulation, frameLayout: frame.layout },
        "Transition1",
        42,
      );
      return { calls, firing, newRngState };
    };

    const flagged = runWith(true);
    const flagless = runWith(false);

    expect(flagged.calls).toBe(1);
    expect(flagless.calls).toBe(6);
    expect(flagged.firing).toBeNull();
    expect(flagless.firing).toBeNull();
    expect(flagged.newRngState).toBe(flagless.newRngState);
  });

  it("fires identically to the enumerating path when the rate is certain", () => {
    const runWith = (tokenIndependent: boolean) => {
      const simulation = makePairSimulation(
        () => CERTAIN_FIRING_RATE,
        tokenIndependent,
      );
      const frame = makeTestFrame({
        places: fourTokens,
        transitions: { Transition1: transitionState() },
      });
      return computePossibleTransition(frame, simulation, "Transition1", 42);
    };

    expect(runWith(true)).toEqual(runWith(false));
  });
});
