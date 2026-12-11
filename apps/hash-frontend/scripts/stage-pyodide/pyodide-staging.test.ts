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
  removeUnplannedFiles,
  stageWheel,
} from "./pyodide-staging";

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

    expect(plan.directory).toBe("v314.0.6-optuna-5.0.0");
    expect(plan.fileNames).toEqual([
      "pyodide.mjs",
      "pyodide.asm.mjs",
      "pyodide.asm.wasm",
      "python_stdlib.zip",
      "pyodide-lock.json",
      "numpy-2.4.6-wasm32.whl",
      "libopenblas-0.3.26.zip",
      "micropip-0.11.1-py3-none-any.whl",
      "optuna-5.0.0-py3-none-any.whl",
    ]);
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

  it.each([
    "../escape-1.0.0-py3-none-any.whl",
    "nested/numpy-2.4.6-wasm32.whl",
    "..\\numpy-2.4.6-wasm32.whl",
    "/abs/numpy-2.4.6-wasm32.whl",
    "numpy-2.4.6-wasm32.tar.gz",
    "numpy-2.4.6-wasm32.whl?x=1",
    "",
  ])(
    "fails when npm's lock names the file %j for a package to stage",
    (fileName) => {
      expect(() =>
        planPyodideStaging({
          runtimeLock,
          npmPyodideVersion: "314.0.6",
          npmLock: {
            ...npmLock,
            packages: {
              ...npmLock.packages,
              numpy: { ...npmLock.packages.numpy, file_name: fileName },
            },
          },
          pinnedWheels,
        }),
      ).toThrow(/numpy.*not a plain \.whl or \.zip file name/);
    },
  );

  it.each([
    "https://files.pythonhosted.org/packages/90/e5/optuna-5.0.0.tar.gz",
    "https://files.pythonhosted.org/packages/90/e5/..%2Foptuna-5.0.0-py3-none-any.whl",
    "https://files.pythonhosted.org/packages/",
  ])(
    "fails when a pinned wheel's URL %s ends in no plain wheel name",
    (url) => {
      expect(() =>
        planPyodideStaging({
          runtimeLock,
          npmPyodideVersion: "314.0.6",
          npmLock,
          pinnedWheels: { optuna: { ...pinnedWheels.optuna, url } },
        }),
      ).toThrow(/optuna.*not a plain \.whl or \.zip file name/);
    },
  );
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

  const noDelay = { retryDelayMs: 0 };

  it.each([
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    [
      "a timeout",
      () =>
        Promise.reject(
          new DOMException("The operation timed out.", "TimeoutError"),
        ),
    ],
    ["a 503", () => Promise.resolve(new Response(null, { status: 503 }))],
  ])("retries after %s and stages the wheel", async (_case, failure) => {
    fetchMock
      .mockImplementationOnce(failure)
      .mockImplementationOnce(failure)
      .mockResolvedValueOnce(new Response(body));

    await stageWheel(wheel, directory, noDelay);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      new Uint8Array(await readFile(path.join(directory, wheel.fileName))),
    ).toEqual(body);
  });

  it("fails naming the URL and the attempt count when every attempt fails", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 502 })),
    );

    await expect(stageWheel(wheel, directory, noDelay)).rejects.toThrow(
      `Fetching ${wheel.url} failed with status 502 after 3 attempts`,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await readdir(directory)).toEqual([]);
  });

  it("does not retry a 4xx", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));

    await expect(stageWheel(wheel, directory, noDelay)).rejects.toThrow(
      `Fetching ${wheel.url} failed with status 404 after 1 attempt`,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a sha256 mismatch", async () => {
    fetchMock.mockResolvedValue(new Response("tampered bytes"));

    await expect(stageWheel(wheel, directory, noDelay)).rejects.toThrow(
      /is pinned/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("removeUnplannedFiles", () => {
  let pyodideRoot: string;

  beforeEach(async () => {
    pyodideRoot = await mkdtemp(path.join(tmpdir(), "stage-pyodide-"));
  });

  afterEach(async () => {
    await rm(pyodideRoot, { recursive: true, force: true });
  });

  it("leaves exactly the planned files in the planned directory", async () => {
    const directory = "v314.0.6-optuna-5.0.1";
    for (const other of ["v314.0.6", "v314.0.6-optuna-5.0.0", "vendor"]) {
      await mkdir(path.join(pyodideRoot, other));
      await writeFile(path.join(pyodideRoot, other, "pyodide.mjs"), "");
    }
    await writeFile(path.join(pyodideRoot, "notes.txt"), "");
    await mkdir(path.join(pyodideRoot, directory, "stray"), {
      recursive: true,
    });
    for (const file of [
      "pyodide.mjs",
      "optuna-5.0.1-py3-none-any.whl",
      // An earlier plan's Optuna, a dropped distribution package and a core
      // file no longer copied.
      "optuna-5.0.0-py3-none-any.whl",
      "tqdm-4.67.1-py3-none-any.whl",
      "pyodide.js",
    ]) {
      await writeFile(path.join(pyodideRoot, directory, file), "");
    }

    await removeUnplannedFiles({
      pyodideRoot,
      directory,
      fileNames: [
        "pyodide.mjs",
        "pyodide-lock.json",
        "optuna-5.0.1-py3-none-any.whl",
      ],
    });

    expect(await readdir(pyodideRoot)).toEqual([directory]);
    expect((await readdir(path.join(pyodideRoot, directory))).sort()).toEqual([
      "optuna-5.0.1-py3-none-any.whl",
      "pyodide.mjs",
    ]);
  });
});
