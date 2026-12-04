import { describe, expect, it } from "vitest";

import { planPyodideStaging } from "./stage-pyodide";

const npmLock = {
  info: { python: "3.14.2" },
  packages: {
    micropip: {
      name: "micropip",
      version: "0.11.1",
      file_name: "micropip-0.11.1-py3-none-any.whl",
      sha256: "aa",
      depends: [],
    },
    numpy: {
      name: "numpy",
      version: "2.4.6",
      file_name: "numpy-2.4.6-wasm32.whl",
      sha256: "bb",
      depends: ["libopenblas"],
    },
    libopenblas: {
      name: "libopenblas",
      version: "0.3.26",
      file_name: "libopenblas-0.3.26.zip",
      sha256: "cc",
      depends: [],
    },
    unused: {
      name: "unused",
      version: "1.0.0",
      file_name: "unused-1.0.0.whl",
      sha256: "dd",
      depends: [],
    },
  },
};

const pinnedWheels = {
  optuna: {
    version: "5.0.0",
    url: "https://files.pythonhosted.org/packages/90/e5/optuna-5.0.0-py3-none-any.whl",
    sha256: "ee",
    imports: ["optuna"],
  },
};

const runtimeLock = {
  pyodide: "314.0.6",
  packages: { optuna: "5.0.0" },
  pyodideDistributionPackages: ["numpy"],
};

describe("planPyodideStaging", () => {
  it("adds the pinned wheels to npm's lock and lists every file to stage", () => {
    const plan = planPyodideStaging({
      runtimeLock,
      npmPyodideVersion: "314.0.6",
      npmLock,
      pinnedWheels,
    });

    expect(plan.directory).toBe("v314.0.6");
    expect(plan.hostedLock).toEqual({
      ...npmLock,
      packages: {
        ...npmLock.packages,
        optuna: {
          name: "optuna",
          version: "5.0.0",
          file_name: "optuna-5.0.0-py3-none-any.whl",
          install_dir: "site",
          sha256: "ee",
          package_type: "package",
          imports: ["optuna"],
          depends: [],
          unvendored_tests: false,
        },
      },
    });
    expect(plan.wheels).toEqual([
      {
        fileName: "numpy-2.4.6-wasm32.whl",
        url: "https://cdn.jsdelivr.net/pyodide/v314.0.6/full/numpy-2.4.6-wasm32.whl",
        sha256: "bb",
      },
      {
        fileName: "libopenblas-0.3.26.zip",
        url: "https://cdn.jsdelivr.net/pyodide/v314.0.6/full/libopenblas-0.3.26.zip",
        sha256: "cc",
      },
      {
        fileName: "micropip-0.11.1-py3-none-any.whl",
        url: "https://cdn.jsdelivr.net/pyodide/v314.0.6/full/micropip-0.11.1-py3-none-any.whl",
        sha256: "aa",
      },
      {
        fileName: "optuna-5.0.0-py3-none-any.whl",
        url: pinnedWheels.optuna.url,
        sha256: "ee",
      },
    ]);
  });

  it("does not change npm's lock", () => {
    const before = structuredClone(npmLock);
    planPyodideStaging({
      runtimeLock,
      npmPyodideVersion: "314.0.6",
      npmLock,
      pinnedWheels,
    });
    expect(npmLock).toEqual(before);
  });

  it("fails when npm's pyodide is not the version the optimizer locks", () => {
    expect(() =>
      planPyodideStaging({
        runtimeLock,
        npmPyodideVersion: "314.0.7",
        npmLock,
        pinnedWheels,
      }),
    ).toThrow(/314\.0\.7.*314\.0\.6/);
  });

  it("fails when no wheel is pinned for a version the optimizer locks", () => {
    expect(() =>
      planPyodideStaging({
        runtimeLock: { ...runtimeLock, packages: { optuna: "5.1.0" } },
        npmPyodideVersion: "314.0.6",
        npmLock,
        pinnedWheels,
      }),
    ).toThrow(/optuna 5\.1\.0/);

    expect(() =>
      planPyodideStaging({
        runtimeLock: {
          ...runtimeLock,
          packages: { optuna: "5.0.0", colorlog: "6.10.1" },
        },
        npmPyodideVersion: "314.0.6",
        npmLock,
        pinnedWheels,
      }),
    ).toThrow(/colorlog 6\.10\.1/);
  });

  it("fails when a wheel is pinned for a package the optimizer no longer locks", () => {
    expect(() =>
      planPyodideStaging({
        runtimeLock: { ...runtimeLock, packages: {} },
        npmPyodideVersion: "314.0.6",
        npmLock,
        pinnedWheels,
      }),
    ).toThrow(/optuna/);
  });

  it("fails when Pyodide's distribution lacks a package the optimizer loads", () => {
    expect(() =>
      planPyodideStaging({
        runtimeLock: { ...runtimeLock, pyodideDistributionPackages: ["scipy"] },
        npmPyodideVersion: "314.0.6",
        npmLock,
        pinnedWheels,
      }),
    ).toThrow(/scipy/);
  });
});
