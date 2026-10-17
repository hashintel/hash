/** Deterministic generators shared by the dashboard's built-in samples. */

/** A small linear congruential generator, so samples are stable across reloads. */
export const createRandom = (seed: number) => {
  let state = seed % 4294967296;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
};

export const gaussian = (random: () => number): number => {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
