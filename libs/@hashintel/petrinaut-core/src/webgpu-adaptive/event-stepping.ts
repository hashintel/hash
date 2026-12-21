/**
 * Event stepping: a run advances from firing to firing instead of from grid
 * step to grid step, as the JS adaptive simulator does
 * (`simulation/steppers/adaptive-stepper.ts`).
 *
 * Every enabled transition is a mode with its rate. The time to the next
 * firing is exponential in the total rate, and the transition that fires is
 * drawn in proportion to its rate. A predicate that holds fires at once,
 * the first in net order. Runs meet at the sample times only: a frame of the
 * dispatch is one sample period, and inside it each run loops over its own
 * events.
 *
 * A dispatch cannot be interrupted, so a run has a budget of events per
 * dispatch. A run that spends it before it reaches the frame is late: it
 * keeps its place, picks up in the next dispatch, and samples the rows it
 * reaches late straight into the global histogram.
 */
import { GPU_STATUS_STUCK } from "../webgpu/compile-net-shader";
import { WgslBailError } from "../webgpu/emit-wgsl";
import { commentSafe } from "../webgpu/wgsl-identifiers";
import { threefryWgsl } from "./threefry";
import { webGpuAdaptiveRefusal } from "./webgpu-adaptive-support";

import type {
  ShaderStepping,
  SteppingFrame,
} from "../webgpu/compile-net-shader";

/** Firings at one instant before a run is declared stuck, as on the CPU. */
const ZERO_TIME_FIRING_LIMIT = 10_000;

/**
 * A rate at or above this fires at once. The CPU compares with `Infinity`,
 * which a shader may assume it never sees.
 */
const IMMEDIATE_RATE = "1.0e30";

/**
 * A run's clock, in words from the stepping's first: the run's index, which
 * is the second word of its generator key; the sample row it has to reach
 * next; the seconds, as f32 bits, it is into its sample period; and the
 * firings in a row that took no time.
 */
const RUN_INDEX_WORD = 0;
const CURSOR_WORD = 1;
const TIME_WORD = 2;
const ZERO_RUN_WORD = 3;
const CLOCK_WORDS = 4;

const registerLines = [
  `  var cursor: u32 = 0u;`,
  `  var time_in_frame: f32 = 0.0;`,
  `  var zero_run: u32 = 0u;`,
  `  var budget: u32 = config.event_budget;`,
  `  var events: u32 = 0u;`,
  `  var late = false;`,
];

const loadLines = (stateOffset: number): string[] => [
  `    rng_key = vec2<u32>(config.seed, state[base + ${stateOffset + RUN_INDEX_WORD}u]);`,
  `    cursor = state[base + ${stateOffset + CURSOR_WORD}u];`,
  `    time_in_frame = bitcast<f32>(state[base + ${stateOffset + TIME_WORD}u]);`,
  `    zero_run = state[base + ${stateOffset + ZERO_RUN_WORD}u];`,
];

const storeLines = (stateOffset: number): string[] => [
  `    state[base + ${stateOffset + CURSOR_WORD}u] = cursor;`,
  `    state[base + ${stateOffset + TIME_WORD}u] = bitcast<u32>(time_in_frame);`,
  `    state[base + ${stateOffset + ZERO_RUN_WORD}u] = zero_run;`,
  `    if (late) { atomicAdd(&progress[0u], 1u); }`,
  `    atomicAdd(&progress[1u], events);`,
  `    atomicMax(&progress[2u], events);`,
];

/**
 * Emits one frame of an event-stepped run, after the frame's sampling: the
 * run's events up to the frame's sample time, or as far as its budget goes.
 *
 * `cursor` is the row the run has to reach next. At the top of frame `f` a
 * run with `cursor == f` is on time and has just been sampled; one with a
 * smaller cursor is late and inside the period that ends at row
 * `cursor + 1`. The loop ends once the cursor passes the frame. A finished
 * run only moves its cursor, so the rows it is owed are sampled with its
 * final state, as a finished run's are on the grid.
 *
 * `emitLateSamples` emits the sampling of the run into row `cursor`.
 */
const emitFrame = (
  push: (line: string) => void,
  { transitions, placeCount, emitLateSamples }: SteppingFrame,
): { compiledLambdas: number[] } => {
  const transitionCount = Math.max(transitions.length, 1);
  const compiledLambdas: number[] = [];

  push(`    loop {`);
  push(`      if (!in_range || cursor > absolute_frame) { break; }`);
  push(`      var advanced = false;`);
  push(`      if (status == 0u) {`);
  push(`        if (budget == 0u) { late = true; break; }`);
  // Declared in the loop body, so every turn starts from zeros.
  push(`        var pending: array<i32, ${Math.max(placeCount, 1)}>;`);
  push(`        var rates: array<f32, ${transitionCount}>;`);
  push(`        var total: f32 = 0.0;`);
  push(`        var immediate: i32 = -1;`);
  push(`        var last_positive: i32 = -1;`);
  push(`        var any_enabled = false;`);
  push("");

  for (const [index, transition] of transitions.entries()) {
    const { name, enabledCondition, typedWeight, emitLambda } = transition;
    if (typedWeight > 0) {
      throw new WgslBailError(
        `transition \`${name}\` consumes typed tokens, which the WebGPU adaptive simulator does not take yet`,
      );
    }
    if (transition.lambdaDrawsRandom) {
      // The lambda is read again after every firing and at every sample time.
      // A rate drawn anew at each sample time makes the run depend on how
      // often it is sampled, which a waiting time must not.
      throw new WgslBailError(
        `transition \`${name}\` draws a random number in its lambda, which would be drawn again at every sample`,
      );
    }
    push(`        // rate: ${commentSafe(name)}`);
    push(`        if (${enabledCondition}) {`);
    push(`          any_enabled = true;`);
    if (emitLambda === null) {
      // No lambda fires as soon as the structure permits, the CPU's default.
      push(`          if (immediate < 0) { immediate = ${index}; }`);
    } else {
      const emitted = emitLambda();
      compiledLambdas.push(index);
      for (const statement of emitted.statements) {
        push(`          ${statement}`);
      }
      if (emitted.isPredicate) {
        push(
          `          if (immediate < 0 && (${emitted.expression})) { immediate = ${index}; }`,
        );
      } else {
        push(`          let rate: f32 = ${emitted.expression};`);
        push(`          if (rate >= ${IMMEDIATE_RATE}) {`);
        push(`            if (immediate < 0) { immediate = ${index}; }`);
        push(`          } else if (rate > 0.0) {`);
        push(`            rates[${index}] = rate;`);
        push(`            total = total + rate;`);
        push(`            last_positive = ${index};`);
        push(`          }`);
      }
    }
    push(`        }`);
  }

  push("");
  push(`        var chosen: i32 = immediate;`);
  push(`        var frame_over = false;`);
  push(`        if (immediate >= 0) {`);
  push(`          zero_run = zero_run + 1u;`);
  push(
    `          if (zero_run > ${ZERO_TIME_FIRING_LIMIT}u) { status = ${GPU_STATUS_STUCK}u; chosen = -1; }`,
  );
  push(`        } else {`);
  push(`          zero_run = 0u;`);
  push(`          if (total > 0.0) {`);
  // The draw is memoryless, so a run that reaches the sample time without
  // firing simply draws again in the next period.
  push(
    `            let waiting = -log(1.0 - rng_next_f32(&rng_state)) / total;`,
  );
  // The last period ends at the run's end time, not at a whole period.
  push(
    `            let period = select(config.sample_period, config.last_period, cursor + 1u >= config.frame_limit);`,
  );
  push(`            if (time_in_frame + waiting > period) {`);
  push(`              frame_over = true;`);
  push(`            } else {`);
  push(`              time_in_frame = time_in_frame + waiting;`);
  push(`              var threshold = rng_next_f32(&rng_state) * total;`);
  push(`              chosen = last_positive;`);
  push(
    `              for (var mode: i32 = 0; mode < ${transitionCount}; mode = mode + 1) {`,
  );
  push(`                threshold = threshold - rates[mode];`);
  push(`                if (threshold < 0.0) { chosen = mode; break; }`);
  push(`              }`);
  push(`            }`);
  push(`          } else if (any_enabled) {`);
  // Enabled at a rate of zero: nothing can fire before the sample time.
  push(`            frame_over = true;`);
  push(`          } else {`);
  push(`            status = 1u;`);
  push(`          }`);
  push(`        }`);
  push("");
  push(`        if (chosen >= 0) {`);
  push(`          switch chosen {`);
  for (const [index, { name, emitEffect }] of transitions.entries()) {
    push(`            case ${index}: { // ${commentSafe(name)}`);
    emitEffect((line) => push(`      ${line}`));
    push(`              firings[${index}u] = firings[${index}u] + 1u;`);
    push(`            }`);
  }
  push(`            default: {}`);
  push(`          }`);
  for (let index = 0; index < placeCount; index++) {
    push(
      `          counts[${index}u] = u32(max(0, i32(counts[${index}u]) + pending[${index}u]));`,
    );
  }
  push(`          budget = budget - 1u;`);
  push(`          events = events + 1u;`);
  push(`        }`);
  push(`        if (frame_over) {`);
  push(`          time_in_frame = 0.0;`);
  push(`          cursor = cursor + 1u;`);
  push(`          advanced = true;`);
  push(`          if (cursor >= config.frame_limit) { status = 2u; }`);
  push(`        }`);
  push(`      } else {`);
  push(`        cursor = cursor + 1u;`);
  push(`        advanced = true;`);
  push(`      }`);
  push(`      if (advanced && cursor <= absolute_frame) {`);
  emitLateSamples(push, "        ");
  push(`      }`);
  push(`    }`);
  return { compiledLambdas };
};

/**
 * The stepping the WebGPU adaptive simulator compiles its shader with.
 */
export const eventStepping: ShaderStepping = {
  id: "event",
  refusal: (sdcpn, extensions) => webGpuAdaptiveRefusal(sdcpn, extensions),
  stateWords: CLOCK_WORDS,
  generator: threefryWgsl,
  registerLines,
  loadLines,
  storeLines,
  // A run behind the frame is sampled when it reaches it.
  sampleDue: "in_range && cursor == absolute_frame",
  emitFrame,
};
