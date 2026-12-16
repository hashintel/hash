import { describe, expect, it } from "vitest";

import { createOptimizerStudyRunner } from "./study-runner";

import type { PyodideLike } from "./pyodide-like";

/**
 * A Pyodide whose `loadPackage("optuna")` loads Optuna and its dependencies as
 * Pyodide's does: a dependency in `fails` reports to the error stream, and
 * Optuna is installed regardless.
 */
const stubPyodide = (fails: readonly string[]) => {
  const loadedPackages: Record<string, string> = {};
  const requested: (string | string[])[] = [];
  const pyodide: PyodideLike = {
    loadedPackages,
    loadPackage: async (names, options) => {
      requested.push(names);
      for (const name of ["numpy", "colorlog", "optuna"]) {
        if (fails.includes(name)) {
          options?.errorCallback?.(
            `The following error occurred while loading ${name}:`,
          );
          options?.errorCallback?.("integrity check failed");
        } else {
          loadedPackages[name] = "default channel";
        }
      }
      return [];
    },
    pyimport: () => ({}),
    runPythonAsync: async () => undefined,
    FS: { mkdirTree: () => {}, writeFile: () => {} },
  };
  return { pyodide, requested };
};

const createRunner = (pyodide: PyodideLike) => {
  const indexURLs: string[] = [];
  const runner = createOptimizerStudyRunner({
    loadPyodide: async ({ indexURL }) => {
      indexURLs.push(indexURL);
      return pyodide;
    },
    indexURL: "https://example.test/pyodide/",
    pythonSources: {},
  });
  return { runner, indexURLs };
};

describe("createOptimizerStudyRunner", () => {
  it("loads optuna from the lock at indexURL", async () => {
    const { pyodide, requested } = stubPyodide([]);
    const { runner, indexURLs } = createRunner(pyodide);

    await expect(runner.ready).resolves.toBeUndefined();
    expect(indexURLs).toEqual(["https://example.test/pyodide/"]);
    expect(requested).toEqual(["optuna"]);
  });

  it("fails naming a dependency of optuna that did not load, though optuna did", async () => {
    const { pyodide } = stubPyodide(["numpy"]);
    const { runner } = createRunner(pyodide);

    await expect(runner.ready).rejects.toThrow(
      "Pyodide did not load optuna and its dependencies from https://example.test/pyodide/: The following error occurred while loading numpy: integrity check failed",
    );
    expect(pyodide.loadedPackages).toHaveProperty("optuna");
  });
});
