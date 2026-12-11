import { describe, expect, it } from "vitest";

import { createOptimizerStudyRunner } from "./study-runner";

import type { PyodideLike } from "./pyodide-like";

/** A Pyodide whose `loadPackage` loads only `loads`, quietly, as Pyodide's does. */
const stubPyodide = (loads: readonly string[]) => {
  const loadedPackages: Record<string, string> = {};
  const requested: string[][] = [];
  const pyodide: PyodideLike = {
    loadedPackages,
    loadPackage: async (names, options) => {
      const asked = typeof names === "string" ? [names] : names;
      requested.push(asked);
      for (const name of asked) {
        if (loads.includes(name)) {
          loadedPackages[name] = "default channel";
        } else {
          options?.errorCallback?.(`Failed to load ${name}`);
        }
      }
      return [];
    },
    pyimport: () => {
      throw new Error("nothing is imported once a package fails to load");
    },
    runPythonAsync: async () => undefined,
    FS: { mkdirTree: () => {}, writeFile: () => {} },
  };
  return { pyodide, requested };
};

describe("createOptimizerStudyRunner", () => {
  it("loads its packages from the lock at indexURL, and fails naming the packages that did not load", async () => {
    const { pyodide, requested } = stubPyodide(["numpy", "optuna"]);
    const indexURLs: string[] = [];

    const runner = createOptimizerStudyRunner({
      loadPyodide: async ({ indexURL }) => {
        indexURLs.push(indexURL);
        return pyodide;
      },
      config: {
        indexURL: "https://example.test/pyodide/",
        packages: ["numpy", "colorlog", "optuna", "tqdm"],
      },
      pythonSources: {},
    });

    await expect(runner.ready).rejects.toThrow(
      "Pyodide did not load colorlog, tqdm from https://example.test/pyodide/: Failed to load colorlog; Failed to load tqdm",
    );
    expect(indexURLs).toEqual(["https://example.test/pyodide/"]);
    expect(requested).toEqual([["numpy", "colorlog", "optuna", "tqdm"]]);
  });
});
