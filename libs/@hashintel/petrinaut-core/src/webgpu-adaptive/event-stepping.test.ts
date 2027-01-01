import { describe, expect, it } from "vitest";

import { resolveNetParameterValues } from "../document/parameter-values";
import { dronePatrol } from "../examples/drone-patrol";
import { sirModel } from "../examples/sir-model";
import { compileHirArtifacts } from "../hir";
import { compileNetShader } from "../webgpu/compile-net-shader";
import { assessGpuEligibility } from "../webgpu/eligibility";
import { hirFromArtifacts } from "../webgpu/hir-from-artifacts";
import { eventStepping } from "./event-stepping";

import type { SDCPN } from "../types/sdcpn";
import type {
  GpuMetricSpec,
  ShaderStepping,
} from "../webgpu/compile-net-shader";

const compileFor = (
  sdcpn: SDCPN,
  stepping: ShaderStepping | undefined,
  metrics: GpuMetricSpec[] = [],
) => {
  const eligibility = assessGpuEligibility(sdcpn);
  if (!eligibility.eligible) {
    throw new Error(
      `net not eligible: ${eligibility.reasons.map((reason) => reason.code).join(", ")}`,
    );
  }
  const lowered = hirFromArtifacts(
    sdcpn,
    compileHirArtifacts(sdcpn, undefined, { includeHir: true }).artifacts,
  );
  return compileNetShader({
    sdcpn,
    profile: eligibility.profile,
    parameterValues: resolveNetParameterValues(sdcpn.parameters, {}, true),
    lambdaHir: lowered.lambdas,
    dynamicsHir: lowered.dynamics,
    kernelHir: lowered.kernels,
    dt: 0.25,
    framesPerDispatch: 300,
    metrics,
    odeMethod: "rk4",
    ...(stepping === undefined ? {} : { stepping }),
  });
};

const sir = sirModel.petriNetDefinition;

const eventShader = (metrics: GpuMetricSpec[] = []) => {
  const result = compileFor(sir, eventStepping, metrics);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.shader;
};

describe("event stepping", () => {
  it("adds the run's clock words to the state, after the status", () => {
    const fixed = compileFor(sir, undefined);
    if (!fixed.ok) {
      throw new Error(fixed.reason);
    }
    const shader = eventShader();
    // Key, cursor, time in frame, firings at one instant.
    expect(shader.stateWordsPerRun).toBe(fixed.shader.stateWordsPerRun + 4);
    expect(shader.events).toEqual({
      rngKeyOffset: shader.statusOffset + 1,
      samplePeriod: 0.25,
    });
    expect(fixed.shader.events).toBeNull();
  });

  it("takes the sample period and the event budget from the config, not from the source", () => {
    const { wgsl } = eventShader();
    expect(wgsl).toContain(
      "  event_budget: u32,\n  sample_period: f32,\n  last_period: f32,",
    );
    expect(wgsl).not.toContain("const DT");
    expect(wgsl).toContain("var budget: u32 = config.event_budget;");
  });

  it("draws from the run's own counter-based stream", () => {
    const { wgsl } = eventShader();
    expect(wgsl).toContain("fn threefry2x32(");
    expect(wgsl).toContain(
      "rng_key = vec2<u32>(config.seed, state[base + 7u]);",
    );
    expect(wgsl).not.toContain("accepts_firing");
  });

  it("waits an exponential time in the total rate and picks a transition in proportion", () => {
    const { wgsl } = eventShader();
    expect(wgsl).toContain(
      "let waiting = -log(1.0 - rng_next_f32(&rng_state)) / total;",
    );
    expect(wgsl).toContain("var threshold = rng_next_f32(&rng_state) * total;");
    expect(wgsl).toContain("threshold = threshold - rates[mode];");
    // The firing that would land past the sample time is dropped: the rate
    // is constant until the next event, so the run draws again from there.
    expect(wgsl).toContain(
      "if (time_in_frame + waiting > period) {\n              frame_over = true;",
    );
  });

  it("ends the last period at the run's end time, not at a whole period", () => {
    const { wgsl } = eventShader();
    expect(wgsl).toContain(
      "let period = select(config.sample_period, config.last_period, cursor + 1u >= config.frame_limit);",
    );
  });

  it("applies a firing's additions in the event that made them", () => {
    const { wgsl } = eventShader();
    const firing = wgsl.slice(wgsl.indexOf("switch chosen {"));
    expect(firing.indexOf("pending[1u] = pending[1u] + 2;")).toBeLessThan(
      firing.indexOf(
        "counts[1u] = u32(max(0, i32(counts[1u]) + pending[1u]));",
      ),
    );
    expect(
      firing.indexOf(
        "counts[1u] = u32(max(0, i32(counts[1u]) + pending[1u]));",
      ),
    ).toBeLessThan(firing.indexOf("budget = budget - 1u;"));
  });

  it("marks a run late when its budget runs out, and deadlocked when nothing is enabled", () => {
    const { wgsl } = eventShader();
    expect(wgsl).toContain("if (budget == 0u) { late = true; break; }");
    expect(wgsl).toContain("if (late) { atomicAdd(&progress[0u], 1u); }");
    expect(wgsl).toContain(
      "} else if (any_enabled) {\n            frame_over = true;\n          } else {\n            status = 1u;",
    );
  });

  it("samples a run in the workgroup only when it has reached the frame, and straight into the row otherwise", () => {
    const { wgsl } = eventShader([
      {
        id: "infected",
        integer: true,
        sampleRuns: "active",
        sample: { kind: "placeCount", placeId: "place__infected" },
      },
    ]);
    expect(wgsl).toContain(
      "if (in_range && cursor == absolute_frame && status == 0u) {",
    );
    expect(wgsl).toContain("if (advanced && cursor <= absolute_frame) {");
    expect(wgsl).toContain("atomicAdd(&hist[cursor * ");
    // The last row is visited again for the runs still behind it.
    expect(wgsl).toContain(
      "let absolute_frame = min(config.base_frame + frame, config.frame_limit);",
    );
  });

  it("refuses a net with typed tokens, with the picker's reason", () => {
    expect(compileFor(dronePatrol.petriNetDefinition, eventStepping)).toEqual({
      ok: false,
      reason: "Typed tokens are not supported yet",
    });
  });

  it("refuses a lambda that draws a random number, which the grid-stepped shader takes", () => {
    const [first, ...rest] = sir.transitions;
    const randomRate: SDCPN = {
      ...sir,
      transitions: [
        { ...first!, lambdaCode: "return 10 * Math.random();" },
        ...rest,
      ],
    };
    expect(compileFor(randomRate, eventStepping)).toEqual({
      ok: false,
      reason: `transition \`${first!.name}\` draws a random number in its lambda, which would be drawn again at every sample`,
    });
    expect(compileFor(randomRate, undefined).ok).toBe(true);
  });

  it("leaves the grid-stepped shader as it was", () => {
    const fixed = compileFor(sir, undefined);
    if (!fixed.ok) {
      throw new Error(fixed.reason);
    }
    expect(fixed.shader.wgsl).toContain("const DT: f32 = 0.25;");
    expect(fixed.shader.wgsl).toContain("accepts_firing");
    expect(fixed.shader.wgsl).not.toContain("threefry2x32");
    expect(fixed.shader.wgsl).not.toContain("progress");
  });
});
