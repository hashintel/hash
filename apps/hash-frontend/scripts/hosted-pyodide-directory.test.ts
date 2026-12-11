import { describe, expect, it } from "vitest";

import { hostedPyodideDirectory } from "./hosted-pyodide-directory";

describe("hostedPyodideDirectory", () => {
  it("names the Pyodide version and every micropip package's version, sorted by name", () => {
    expect(
      hostedPyodideDirectory({
        pyodideVersion: "314.0.6",
        packages: { optuna: "5.0.0", colorlog: "6.10.1" },
      }),
    ).toBe("v314.0.6-colorlog-6.10.1-optuna-5.0.0");
  });

  it("changes when only a micropip package's version changes", () => {
    const before = hostedPyodideDirectory({
      pyodideVersion: "314.0.6",
      packages: { optuna: "5.0.0", colorlog: "6.10.1" },
    });
    const after = hostedPyodideDirectory({
      pyodideVersion: "314.0.6",
      packages: { optuna: "5.0.1", colorlog: "6.10.1" },
    });
    expect(after).not.toBe(before);
  });
});
