/**
 * What each simulator makes of a stochastic lambda's value, pinned as it is.
 *
 * One net throughout: a pool of five tokens on a read arc, a transition that
 * adds a token to `Fired` each time it fires, and `k = 2`. The pool never
 * changes, so the firings per second are the rate the simulator gives the
 * lambda.
 *
 * The simulators disagree, and the expected values below record that: they
 * are measurements, not a statement of what the rate should be. A change to
 * the firing rule changes this file.
 */
import { describe, expect, it } from "vitest";

import { resolveNetParameterValues } from "../document/parameter-values";
import { compileHirArtifacts } from "../hir/compile";
import { compilePetrinautModel } from "../simulation/compiled-model";
import { getPlaceIndex } from "../simulation/monte-carlo/layout";
import { createAdaptiveStepper } from "../simulation/steppers/adaptive-stepper";
import { createFixedStepStepper } from "../simulation/steppers/fixed-step-stepper";
import { evaluateHazards } from "../simulation/steppers/transition-hazards";
import { compileNetShader } from "../webgpu/compile-net-shader";
import { assessGpuEligibility } from "../webgpu/eligibility";
import { hirFromArtifacts } from "../webgpu/hir-from-artifacts";

import type { InitialMarking } from "../simulation/api";
import type { RunStepper } from "../simulation/steppers/run-stepper";
import type { SDCPN } from "../types/sdcpn";

const poolSize = 5;
const rateConstant = 2;

type RateCase = {
  label: string;
  coloured: boolean;
  /** Tokens the transition's arc takes from the pool. */
  weight: number;
  lambda: string;
  /**
   * `read` leaves the pool alone. `standard` consumes the tokens and a
   * kernel puts them back, which is the same net to a CPU simulator and the
   * only form in which the shader reads a token's attribute.
   */
  arc?: "read" | "standard";
  /** Firings per second on the adaptive simulator. */
  adaptive: number;
  /** Firings per second on every fixed-step simulator, as the step goes to zero. */
  fixedStep: number;
  /** How many firing modes the adaptive simulator gives the transition. */
  modes: number;
};

const constant = "parameters.k";
const timesCount = "parameters.k * input.Pool.count";
const timesAttribute = "parameters.k * input.Pool[0].v";
const timesCountAndAttribute =
  "parameters.k * input.Pool.count * input.Pool[0].v";

const cases: RateCase[] = [
  {
    label: "uncoloured pool, `k`",
    coloured: false,
    weight: 1,
    lambda: constant,
    adaptive: 2,
    fixedStep: 2,
    modes: 1,
  },
  {
    label: "coloured pool, `k`",
    coloured: true,
    weight: 1,
    lambda: constant,
    adaptive: 2,
    fixedStep: 2,
    modes: 1,
  },
  {
    label: "uncoloured pool, `k * count`",
    coloured: false,
    weight: 1,
    lambda: timesCount,
    adaptive: 10,
    fixedStep: 10,
    modes: 1,
  },
  {
    label: "coloured pool, `k * count`",
    coloured: true,
    weight: 1,
    lambda: timesCount,
    adaptive: 10,
    fixedStep: 10,
    modes: 1,
  },
  {
    label: "coloured pool, `k * token.v`",
    coloured: true,
    weight: 1,
    lambda: timesAttribute,
    adaptive: 10,
    fixedStep: 2,
    modes: 5,
  },
  {
    label: "coloured pool, `k * count * token.v`",
    coloured: true,
    weight: 1,
    lambda: timesCountAndAttribute,
    adaptive: 50,
    fixedStep: 10,
    modes: 5,
  },
  {
    label: "coloured pool, weight 2, `k * token.v`",
    coloured: true,
    weight: 2,
    lambda: timesAttribute,
    adaptive: 20,
    fixedStep: 2,
    modes: 10,
  },
  // The same arc as the row above with a lambda of the same value: the
  // adaptive simulator's rate is ten times lower, because the lambda no
  // longer reads a token.
  {
    label: "coloured pool, weight 2, `k`",
    coloured: true,
    weight: 2,
    lambda: constant,
    adaptive: 2,
    fixedStep: 2,
    modes: 1,
  },
];

/** The rows that read a token's attribute, with the tokens consumed and put back. */
const consumedAndReturned: RateCase[] = cases
  .filter((rateCase) => rateCase.modes > 1)
  .map((rateCase) => ({
    ...rateCase,
    label: `${rateCase.label}, consumed and returned`,
    arc: "standard",
  }));

const rateNet = ({
  coloured,
  weight,
  lambda,
  arc = "read",
}: RateCase): SDCPN => ({
  places: [
    {
      id: "pool",
      name: "Pool",
      colorId: coloured ? "item" : null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "fired",
      name: "Fired",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "fire",
      name: "Fire",
      inputArcs: [{ placeId: "pool", weight, type: arc }],
      outputArcs: [
        { placeId: "fired", weight: 1 },
        ...(arc === "standard" ? [{ placeId: "pool", weight }] : []),
      ],
      lambdaType: "stochastic",
      lambdaCode: `export default Lambda((input, parameters) => ${lambda});`,
      transitionKernelCode:
        arc === "standard"
          ? `export default TransitionKernel((input) => ({ Pool: [${Array.from(
              { length: weight },
              (_, index) => `{ v: input.Pool[${index}].v }`,
            ).join(", ")}] }));`
          : "",
      x: 0,
      y: 0,
    },
  ],
  types: coloured
    ? [
        {
          id: "item",
          name: "Item",
          iconSlug: "circle",
          displayColor: "#000",
          elements: [{ id: "v", name: "v", type: "real" }],
        },
      ]
    : [],
  differentialEquations: [],
  parameters: [
    {
      id: "k",
      name: "k",
      title: "k",
      type: "real",
      defaultValue: String(rateConstant),
    },
  ],
});

/** Five tokens in the pool, each with `v = 1` when the pool is coloured. */
const markingOf = ({ coloured }: RateCase): InitialMarking => ({
  pool: coloured
    ? Array.from({ length: poolSize }, () => ({ v: 1 }))
    : poolSize,
  fired: 0,
});

const compiled = (rateCase: RateCase) => {
  const sdcpn = rateNet(rateCase);
  const { artifacts, failures } = compileHirArtifacts(sdcpn, undefined, {
    includeHir: true,
  });
  expect(failures).toEqual([]);
  return { sdcpn, artifacts };
};

const stepperConfig = (rateCase: RateCase, maxTime: number) => {
  const { sdcpn, artifacts } = compiled(rateCase);
  return {
    sdcpn,
    initialMarking: markingOf(rateCase),
    parameterValues: { k: String(rateConstant) },
    seed: 11,
    maxTime,
    hirArtifacts: artifacts,
  };
};

/** Runs the stepper to the end of its run and returns how often the transition fired. */
const firingsOf = (stepper: RunStepper): number => {
  for (;;) {
    const advance = stepper.advance();
    if (advance.error !== null) {
      throw new Error(advance.error);
    }
    if (advance.completion !== null) {
      break;
    }
  }
  const { frameLayout } = stepper.run.simulation;
  return (
    stepper.run.currentFrame.placeCounts[getPlaceIndex(frameLayout, "fired")] ??
    0
  );
};

/**
 * Whether `firings` is within four standard deviations of a binomial count
 * of `steps` trials at probability `1 - exp(-rate * dt)`: what a fixed-step
 * simulator gives a transition of that rate.
 */
const expectFixedStepRate = (
  firings: number,
  { rate, dt, steps }: { rate: number; dt: number; steps: number },
): void => {
  const probability = 1 - Math.exp(-rate * dt);
  const mean = steps * probability;
  expect(Math.abs(firings - mean)).toBeLessThanOrEqual(
    4 * Math.sqrt(mean * (1 - probability)),
  );
};

const smallStep = { dt: 0.001, maxTime: 100 };

describe("adaptive simulator", () => {
  it.each(cases)(
    "$label: $adaptive firings per second over $modes mode(s)",
    (rateCase) => {
      const stepper = createAdaptiveStepper(stepperConfig(rateCase, 200), {
        tolerance: 1e-6,
      });

      const hazards = evaluateHazards(stepper.run, stepper.run.currentFrame);
      expect(hazards.total).toBe(rateCase.adaptive);
      expect(hazards.modes).toHaveLength(rateCase.modes);

      // A Poisson count over the run: mean and variance `rate * time`.
      const mean = rateCase.adaptive * 200;
      expect(Math.abs(firingsOf(stepper) - mean)).toBeLessThanOrEqual(
        4 * Math.sqrt(mean),
      );
    },
  );

  it.each(consumedAndReturned)("$label: $adaptive", (rateCase) => {
    const stepper = createAdaptiveStepper(stepperConfig(rateCase, 1), {
      tolerance: 1e-6,
    });

    expect(evaluateHazards(stepper.run, stepper.run.currentFrame).total).toBe(
      rateCase.adaptive,
    );
  });
});

describe("fixed-step simulator", () => {
  it.each([...cases, ...consumedAndReturned])(
    "$label: $fixedStep firings per second",
    (rateCase) => {
      const { dt, maxTime } = smallStep;
      const firings = firingsOf(
        createFixedStepStepper(stepperConfig(rateCase, maxTime), { dt }),
      );

      expectFixedStepRate(firings, {
        rate: rateCase.fixedStep,
        dt,
        steps: maxTime / dt,
      });
    },
  );

  it("fires a nominal rate of 10 about 6.3 times per second at a step of 0.1", () => {
    const rateCase = cases.find(
      ({ lambda, coloured }) => lambda === timesCount && !coloured,
    )!;
    const maxTime = 2000;
    const firings = firingsOf(
      createFixedStepStepper(stepperConfig(rateCase, maxTime), { dt: 0.1 }),
    );

    // One firing per step at most, with probability 1 - exp(-10 * 0.1).
    expectFixedStepRate(firings, { rate: 10, dt: 0.1, steps: maxTime / 0.1 });
    expect(firings / maxTime).toBeGreaterThan(6.2);
    expect(firings / maxTime).toBeLessThan(6.45);
  });
});

describe("compiled model", () => {
  it.each(cases)("$label: $fixedStep firings per second", (rateCase) => {
    const { sdcpn, artifacts } = compiled(rateCase);
    const { dt, maxTime } = smallStep;
    const result = compilePetrinautModel({
      sdcpn,
      hirArtifacts: artifacts,
    }).run({
      initialMarking: markingOf(rateCase),
      parameterValues: { k: String(rateConstant) },
      seed: 11,
      dt,
      maxTime,
    });

    expectFixedStepRate(result.finalPlaceTokenCounts.fired ?? 0, {
      rate: rateCase.fixedStep,
      dt,
      steps: maxTime / dt,
    });
  });
});

/**
 * The suite has no device, so these pin the shader's firing rule, from which
 * the rates follow: one uniform per transition per step, tested against
 * `1 - exp(-lambda * dt)`, as the fixed-step simulator does.
 */
describe("WebGPU fixed-step simulator", () => {
  const shaderOf = (rateCase: RateCase) => {
    const { sdcpn, artifacts } = compiled(rateCase);
    const eligibility = assessGpuEligibility(sdcpn);
    if (!eligibility.eligible) {
      throw new Error(
        `net not eligible: ${eligibility.reasons
          .map((reason) => reason.code)
          .join(", ")}`,
      );
    }
    const lowered = hirFromArtifacts(sdcpn, artifacts);
    return compileNetShader({
      sdcpn,
      profile: eligibility.profile,
      parameterValues: resolveNetParameterValues(sdcpn.parameters, {}, true),
      lambdaHir: lowered.lambdas,
      dynamicsHir: lowered.dynamics,
      kernelHir: lowered.kernels,
      dt: 0.1,
      framesPerDispatch: 10,
      metrics: [],
      odeMethod: "rk4",
    });
  };

  const occurrences = (text: string, part: string): number =>
    text.split(part).length - 1;

  it.each(cases.filter((rateCase) => rateCase.modes === 1))(
    "$label: one acceptance test per step, on the lambda's value",
    (rateCase) => {
      const result = shaderOf(rateCase);

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const { wgsl } = result.shader;
      const rate =
        rateCase.lambda === constant ? "2.0" : "(2.0 * f32(counts[0u]))";
      expect(wgsl).toContain(`fires = accepts_firing(${rate}, DT, u);`);
      expect(occurrences(wgsl, "let u = rng_next_f32(&rng_state);")).toBe(1);
      expect(wgsl).not.toContain("cand_0");
    },
  );

  it.each(cases.filter((rateCase) => rateCase.modes > 1))(
    "$label: no shader, a token read through a read arc does not compile",
    (rateCase) => {
      expect(shaderOf(rateCase)).toEqual({
        ok: false,
        reason: "index access on a non-array",
      });
    },
  );

  it.each(consumedAndReturned)(
    "$label: every candidate is tested against the step's one draw, and the first to pass fires",
    (rateCase) => {
      const result = shaderOf(rateCase);

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const { wgsl } = result.shader;
      expect(occurrences(wgsl, "let u = rng_next_f32(&rng_state);")).toBe(1);
      expect(occurrences(wgsl, "accepts_firing(")).toBe(2);
      const drawAt = wgsl.indexOf("let u = rng_next_f32(&rng_state);");
      const scanAt = wgsl.indexOf(
        rateCase.weight === 2 ? "for (var x: u32" : "for (var cand_0: u32",
      );
      expect(scanAt).toBeGreaterThan(drawAt);
      expect(wgsl.slice(scanAt)).toMatch(/if \(fires\) \{[^}]*break;/);
    },
  );
});
