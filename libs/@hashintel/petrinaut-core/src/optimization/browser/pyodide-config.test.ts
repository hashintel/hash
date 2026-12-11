import { describe, expect, it } from "vitest";

import runtimeLock from "@local/petrinaut-optimizer-core/runtime-lock.json";

import { optimizerPyodidePackages } from "./pyodide-config";

describe("optimizerPyodidePackages", () => {
  it("names the distribution packages and the optimizer packages of the shared runtime lock", () => {
    expect(optimizerPyodidePackages).toEqual([
      ...runtimeLock.pyodideDistributionPackages,
      ...Object.keys(runtimeLock.packages),
    ]);
    expect(optimizerPyodidePackages).toContain("optuna");
  });
});
