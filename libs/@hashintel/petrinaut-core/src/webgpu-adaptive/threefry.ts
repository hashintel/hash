/* eslint-disable no-bitwise -- a counter-based generator is bit manipulation by definition */

const ROTATIONS = [13, 15, 26, 6, 17, 29, 16, 24] as const;
const ROUNDS = 20;
/** The parity constant of the Threefish key schedule, for 32-bit words. */
const KEY_SCHEDULE_PARITY = 0x1bd11bda;

/**
 * Threefry 2x32 with 20 rounds (Salmon et al. 2011, "Parallel random
 * numbers: as easy as 1, 2, 3"): the two words a key gives a counter.
 *
 * The shader draws a run's numbers from this function (`threefryWgsl`),
 * keyed by the experiment's seed and the run's index and counted by the
 * run's draws. This is the same function on the host, so a test can say
 * what the device has to produce.
 */
export const threefry2x32 = (
  key: readonly [number, number],
  counter: readonly [number, number],
): [number, number] => {
  const schedule = [
    key[0] >>> 0,
    key[1] >>> 0,
    (KEY_SCHEDULE_PARITY ^ key[0] ^ key[1]) >>> 0,
  ] as const;
  let x0 = (counter[0] + schedule[0]) >>> 0;
  let x1 = (counter[1] + schedule[1]) >>> 0;
  for (let round = 0; round < ROUNDS; round++) {
    const rotation = ROTATIONS[round % ROTATIONS.length]!;
    x0 = (x0 + x1) >>> 0;
    x1 = (((x1 << rotation) | (x1 >>> (32 - rotation))) ^ x0) >>> 0;
    if (round % 4 === 3) {
      const injection = (round + 1) / 4;
      x0 = (x0 + schedule[injection % 3]!) >>> 0;
      x1 = (x1 + schedule[(injection + 1) % 3]! + injection) >>> 0;
    }
  }
  return [x0, x1];
};

/**
 * Draw `draw` of run `runIndex` of an experiment seeded with `seed`, as the
 * shader's `rng_next_u32` returns it.
 */
export const eventRunDraw = (
  seed: number,
  runIndex: number,
  draw: number,
): number => threefry2x32([seed, runIndex], [draw, 0])[0];

/**
 * The generator of the WebGPU adaptive simulator's shader.
 *
 * Threefry maps a key and a counter to two words with nothing but 32-bit
 * add, rotate and xor, so WGSL computes it without a 64-bit product. A run's
 * key is the experiment's seed and the run's experiment-wide index, and its
 * state is the number of draws it has made. Two runs therefore never share a
 * stream, however many runs an experiment has, which a 32-bit state on one
 * cycle cannot give.
 *
 * `rng_next_u32` and `rng_next_f32` keep the signatures of the grid-stepped
 * shader's generator, so the emitters that draw from `rng_state` serve both.
 */
export const threefryWgsl = `
// The run's stream: (experiment seed, experiment-wide run index).
var<private> rng_key: vec2<u32>;

fn threefry_round(x: vec2<u32>, rotation: u32) -> vec2<u32> {
  let sum = x.x + x.y;
  return vec2<u32>(sum, ((x.y << rotation) | (x.y >> (32u - rotation))) ^ sum);
}

// Threefry 2x32, 20 rounds.
fn threefry2x32(key: vec2<u32>, counter: vec2<u32>) -> vec2<u32> {
  let ks = array<u32, 3>(key.x, key.y, 0x1BD11BDAu ^ key.x ^ key.y);
  var x = counter + key;
  for (var block: u32 = 0u; block < 5u; block = block + 1u) {
    if (block % 2u == 0u) {
      x = threefry_round(x, 13u);
      x = threefry_round(x, 15u);
      x = threefry_round(x, 26u);
      x = threefry_round(x, 6u);
    } else {
      x = threefry_round(x, 17u);
      x = threefry_round(x, 29u);
      x = threefry_round(x, 16u);
      x = threefry_round(x, 24u);
    }
    let injection = block + 1u;
    x = x + vec2<u32>(ks[injection % 3u], ks[(injection + 1u) % 3u] + injection);
  }
  return x;
}

// \`rng\` counts the run's draws; each draw is one block of the run's stream.
fn rng_next_u32(rng: ptr<function, u32>) -> u32 {
  let draw = *rng;
  *rng = draw + 1u;
  return threefry2x32(rng_key, vec2<u32>(draw, 0u)).x;
}

// Uniform in [0, 1). Dividing a 24-bit mantissa keeps every result exactly
// representable in f32, which a full 32-bit divide would not.
fn rng_next_f32(rng: ptr<function, u32>) -> f32 {
  return f32(rng_next_u32(rng) >> 8u) * 5.9604645e-8;
}
`;
