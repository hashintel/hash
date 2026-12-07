import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  planPyodideStaging,
  removeOtherVersions,
  stageWheel,
} from "./stage-pyodide";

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

describe("stageWheel", () => {
  const body = new TextEncoder().encode("wheel bytes");
  const wheel = {
    fileName: "optuna-5.0.0-py3-none-any.whl",
    url: "https://files.pythonhosted.org/packages/90/e5/optuna-5.0.0-py3-none-any.whl",
    sha256: createHash("sha256").update(body).digest("hex"),
  };

  let directory: string;
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "stage-pyodide-"));
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  });

  it("writes a fetched wheel whose sha256 matches the pin", async () => {
    fetchMock.mockResolvedValue(new Response(body));

    await stageWheel(wheel, directory);

    expect(fetchMock).toHaveBeenCalledWith(wheel.url, {
      signal: expect.any(AbortSignal),
    });
    expect(
      new Uint8Array(await readFile(path.join(directory, wheel.fileName))),
    ).toEqual(body);
  });

  it("fails and writes nothing when a fetched wheel's sha256 does not match the pin", async () => {
    fetchMock.mockResolvedValue(new Response("tampered bytes"));

    await expect(stageWheel(wheel, directory)).rejects.toThrow(
      new RegExp(`sha256 \\w+, but ${wheel.sha256} is pinned`),
    );
    expect(await readdir(directory)).toEqual([]);
  });

  it("does not fetch a wheel already staged with the pinned sha256", async () => {
    await writeFile(path.join(directory, wheel.fileName), body);

    await stageWheel(wheel, directory);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("removeOtherVersions", () => {
  let pyodideRoot: string;

  beforeEach(async () => {
    pyodideRoot = await mkdtemp(path.join(tmpdir(), "stage-pyodide-"));
  });

  afterEach(async () => {
    await rm(pyodideRoot, { recursive: true, force: true });
  });

  it("removes directories staged for other versions and keeps the rest", async () => {
    for (const version of ["v314.0.5", "v314.0.6", "v0.29.3"]) {
      await mkdir(path.join(pyodideRoot, version));
      await writeFile(path.join(pyodideRoot, version, "pyodide.mjs"), "");
    }
    await mkdir(path.join(pyodideRoot, "vendor"));
    await mkdir(path.join(pyodideRoot, "v2-notes"));
    await writeFile(path.join(pyodideRoot, "v314.0.4.txt"), "");

    await removeOtherVersions(pyodideRoot, "v314.0.6");

    expect((await readdir(pyodideRoot)).sort()).toEqual([
      "v2-notes",
      "v314.0.4.txt",
      "v314.0.6",
      "vendor",
    ]);
    expect(await readdir(path.join(pyodideRoot, "v314.0.6"))).toEqual([
      "pyodide.mjs",
    ]);
  });
});
