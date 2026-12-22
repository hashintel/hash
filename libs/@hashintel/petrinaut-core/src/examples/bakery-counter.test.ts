import { describe, expect, it } from "vitest";

import { PETRINAUT_DEFAULT_SEED } from "../simulation/api";
import { compilePetrinautModel } from "../simulation/compiled-model";
import { bakeryCounter } from "./bakery-counter";

const sdcpn = bakeryCounter.petriNetDefinition;
const constraints = sdcpn.constraints ?? [];

describe("Bakery Counter", () => {
  it("has every constraint settled by a run of a minute", () => {
    const run = compilePetrinautModel({ sdcpn }).simulate({
      maxTime: 60,
      seed: PETRINAUT_DEFAULT_SEED,
    });

    const settled = constraints.map(({ name }) => {
      const result = run.constraints[name];
      return [
        name,
        result?.status === "monitored" ? result.verdict.holds !== null : false,
      ];
    });
    expect(settled).toEqual(constraints.map(({ name }) => [name, true]));
    // The oven outpaces the customers, so the tenth loaf is always sold.
    const tenSold = run.constraints.TenSold;
    expect(tenSold?.status === "monitored" && tenSold.verdict.holds).toBe(true);
  });
});
