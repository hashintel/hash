import runtimeLock from "@local/petrinaut-optimizer-core/runtime-lock.json";

export type OptimizerPyodideConfig = {
  /**
   * Where Pyodide loads from: a served copy of the optimizer's Pyodide bundle,
   * whose `pyodide-lock.json` lists every package in `packages`.
   */
  readonly indexURL: string;
  /** Packages loaded from the lock at `indexURL` with `pyodide.loadPackage`. */
  readonly packages: readonly string[];
};

/** The Python packages the optimizer loads, named by the shared runtime lock. */
export const optimizerPyodidePackages: readonly string[] = [
  ...runtimeLock.pyodideDistributionPackages,
  ...Object.keys(runtimeLock.packages),
];
