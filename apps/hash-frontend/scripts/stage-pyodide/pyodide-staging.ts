/**
 * Stages the Pyodide runtime that Petrinaut's in-browser optimizer loads into
 * `public/pyodide/<directory>/`, so the process page serves it from HASH's own
 * origin rather than from jsDelivr and PyPI. `../hosted-pyodide-directory.ts`
 * names the directory.
 *
 * Versions come from the optimizer's own lock,
 * `libs/@local/petrinaut-optimizer-core/python/runtime-lock.json`:
 * - Pyodide's core files are copied from the npm `pyodide` package, which must
 *   be the version the lock names.
 * - The distribution packages the optimizer loads, and micropip, are fetched
 *   from jsDelivr's copy of the same distribution and checked against the
 *   `sha256` in npm `pyodide`'s `pyodide-lock.json`.
 * - The PyPI packages the optimizer installs with micropip are fetched from the
 *   URLs pinned in `../pyodide-wheels.json` and checked against the `sha256`
 *   pinned there. They are added to the hosted `pyodide-lock.json`, from which
 *   micropip installs them.
 *
 * Any mismatch fails the step, so an optimizer upgrade breaks the build rather
 * than drifting. Wheels already staged with the right `sha256` are not fetched
 * again, and afterwards `public/pyodide/` holds exactly the planned files.
 */
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { hostedPyodideDirectory } from "../hosted-pyodide-directory.ts";

type RuntimeLock = {
  readonly pyodide: string;
  readonly packages: Readonly<Record<string, string>>;
  readonly pyodideDistributionPackages: readonly string[];
};

type NpmLockPackage = {
  readonly name: string;
  readonly version: string;
  readonly file_name: string;
  readonly sha256: string;
  readonly depends: readonly string[];
};

type NpmLock = {
  readonly info: unknown;
  readonly packages: Readonly<Record<string, NpmLockPackage>>;
};

type PinnedWheel = {
  readonly version: string;
  readonly url: string;
  readonly sha256: string;
  readonly imports: readonly string[];
};

type StagedWheel = {
  readonly fileName: string;
  readonly url: string;
  readonly sha256: string;
};

/** Pyodide's core files, copied as they are from the npm package. */
const coreFiles = [
  "pyodide.mjs",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
];

const hostedLockFile = "pyodide-lock.json";

/**
 * A file name that is safe to use as a path inside the staging directory and
 * as the last segment of a URL: a plain basename ending in `.whl` or `.zip`,
 * the only package file types Pyodide 314's lock uses.
 */
const packageFileNamePattern = /^[A-Za-z0-9][\w.+-]*\.(?:whl|zip)$/;

const assertPackageFileName = (fileName: string, source: string) => {
  if (!packageFileNamePattern.test(fileName)) {
    throw new Error(
      `${source} names the file ${JSON.stringify(fileName)}, which is not a plain .whl or .zip file name`,
    );
  }
};

/**
 * What to stage for the optimizer's runtime lock: the directory, the wheels to
 * fetch, the hosted `pyodide-lock.json` (npm's lock plus an entry for each
 * pinned wheel) and every file the directory holds once staged. Throws when
 * the inputs disagree.
 */
export const planPyodideStaging = ({
  runtimeLock,
  npmPyodideVersion,
  npmLock,
  pinnedWheels,
}: {
  runtimeLock: RuntimeLock;
  npmPyodideVersion: string;
  npmLock: NpmLock;
  pinnedWheels: Readonly<Record<string, PinnedWheel>>;
}): {
  directory: string;
  wheels: StagedWheel[];
  hostedLock: NpmLock;
  fileNames: string[];
} => {
  if (npmPyodideVersion !== runtimeLock.pyodide) {
    throw new Error(
      `The npm pyodide package is ${npmPyodideVersion}, but the optimizer's runtime lock pins Pyodide ${runtimeLock.pyodide}`,
    );
  }

  const distributionBaseUrl = `https://cdn.jsdelivr.net/pyodide/v${runtimeLock.pyodide}/full/`;
  const distributionWheels: StagedWheel[] = [];
  const visited = new Set<string>();
  const visit = (name: string) => {
    if (visited.has(name)) {
      return;
    }
    visited.add(name);
    const entry = npmLock.packages[name];
    if (!entry) {
      throw new Error(
        `Pyodide ${runtimeLock.pyodide}'s pyodide-lock.json has no package ${name}`,
      );
    }
    assertPackageFileName(
      entry.file_name,
      `Pyodide ${runtimeLock.pyodide}'s pyodide-lock.json entry for ${name}`,
    );
    distributionWheels.push({
      fileName: entry.file_name,
      url: `${distributionBaseUrl}${entry.file_name}`,
      sha256: entry.sha256,
    });
    for (const dependency of entry.depends) {
      visit(dependency);
    }
  };
  for (const name of [...runtimeLock.pyodideDistributionPackages, "micropip"]) {
    visit(name);
  }

  for (const name of Object.keys(pinnedWheels)) {
    if (!(name in runtimeLock.packages)) {
      throw new Error(
        `pyodide-wheels.json pins ${name}, which the optimizer's runtime lock does not install`,
      );
    }
  }

  const pinnedEntries = Object.entries(runtimeLock.packages).map(
    ([name, version]) => {
      const pinned = pinnedWheels[name];
      if (!pinned || pinned.version !== version) {
        throw new Error(
          `pyodide-wheels.json pins no wheel for ${name} ${version}, which the optimizer's runtime lock installs`,
        );
      }
      const fileName = path.posix.basename(new URL(pinned.url).pathname);
      assertPackageFileName(fileName, `pyodide-wheels.json's URL for ${name}`);
      return {
        wheel: { fileName, url: pinned.url, sha256: pinned.sha256 },
        lockEntry: {
          depends: [],
          file_name: fileName,
          imports: [...pinned.imports],
          install_dir: "site",
          name,
          package_type: "package",
          sha256: pinned.sha256,
          unvendored_tests: false,
          version,
        },
      };
    },
  );

  const wheels = [
    ...distributionWheels,
    ...pinnedEntries.map(({ wheel }) => wheel),
  ];

  return {
    directory: hostedPyodideDirectory({
      pyodideVersion: npmPyodideVersion,
      packages: runtimeLock.packages,
    }),
    wheels,
    hostedLock: {
      ...npmLock,
      packages: {
        ...npmLock.packages,
        ...Object.fromEntries(
          pinnedEntries.map(({ lockEntry }) => [lockEntry.name, lockEntry]),
        ),
      },
    },
    fileNames: [
      ...coreFiles,
      hostedLockFile,
      ...wheels.map(({ fileName }) => fileName),
    ],
  };
};

const sha256Of = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const readJson = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(file, "utf8"));

/** How long one download attempt may take before it counts as failed. */
const fetchTimeoutMs = 60_000;

/** How many times a wheel's download is tried before staging fails. */
const fetchAttempts = 3;

/**
 * Downloads `url` once. Resolves to the body, or rejects with `retryable`
 * set for a network error, a timeout or a 5xx, and unset for anything else.
 */
const fetchOnce = async (
  url: string,
): Promise<
  | { ok: true; bytes: Uint8Array }
  | { ok: false; retryable: boolean; reason: string; cause?: unknown }
> => {
  const signal = AbortSignal.timeout(fetchTimeoutMs);
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      return {
        ok: false,
        retryable: response.status >= 500,
        reason: `status ${response.status}`,
      };
    }
    return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
  } catch (error) {
    return {
      ok: false,
      retryable: true,
      reason: signal.aborted
        ? `a timeout after ${fetchTimeoutMs / 1000} s`
        : `${error instanceof Error ? error.message : String(error)}`,
      cause: error,
    };
  }
};

/**
 * Fetches a wheel into `directory` unless it is already there with the pinned
 * `sha256`. A network error, a timeout or a 5xx is retried, `fetchAttempts`
 * times in all, waiting `retryDelayMs` times the attempt number between
 * attempts; a 4xx is not. Throws, writing nothing, when no attempt succeeds or
 * the fetched body's `sha256` differs from the pin, which is never retried.
 */
export const stageWheel = async (
  wheel: StagedWheel,
  directory: string,
  { retryDelayMs = 2_000 }: { retryDelayMs?: number } = {},
) => {
  const target = path.join(directory, wheel.fileName);
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256Of(existing) === wheel.sha256) {
    return;
  }

  let bytes: Uint8Array | undefined;
  for (let attempt = 1; !bytes; attempt++) {
    const result = await fetchOnce(wheel.url);
    if (result.ok) {
      bytes = result.bytes;
    } else if (!result.retryable || attempt === fetchAttempts) {
      throw new Error(
        `Fetching ${wheel.url} failed with ${result.reason} after ${attempt} ${attempt === 1 ? "attempt" : "attempts"}`,
        { cause: result.cause },
      );
    } else {
      await new Promise((resolve) => {
        setTimeout(resolve, retryDelayMs * attempt);
      });
    }
  }

  const actual = sha256Of(bytes);
  if (actual !== wheel.sha256) {
    throw new Error(
      `${wheel.url} has sha256 ${actual}, but ${wheel.sha256} is pinned`,
    );
  }
  await writeFile(target, bytes);
};

/**
 * Removes everything in `pyodideRoot` except `directory`, and everything in
 * `directory` except `fileNames`, so the task's cache output holds exactly the
 * plan: no other runtime, and no wheel or core file an earlier plan staged.
 */
export const removeUnplannedFiles = async ({
  pyodideRoot,
  directory,
  fileNames,
}: {
  pyodideRoot: string;
  directory: string;
  fileNames: readonly string[];
}) => {
  const planned = new Set(fileNames);
  const [rootEntries, directoryEntries] = await Promise.all([
    readdir(pyodideRoot),
    readdir(path.join(pyodideRoot, directory)),
  ]);
  await Promise.all([
    ...rootEntries
      .filter((name) => name !== directory)
      .map((name) =>
        rm(path.join(pyodideRoot, name), { recursive: true, force: true }),
      ),
    ...directoryEntries
      .filter((name) => !planned.has(name))
      .map((name) =>
        rm(path.join(pyodideRoot, directory, name), {
          recursive: true,
          force: true,
        }),
      ),
  ]);
};

/**
 * Stages the optimizer's Pyodide runtime into `<packageRoot>/public/pyodide/`,
 * reading the runtime lock, npm `pyodide` and the pinned wheels.
 */
export const stagePyodide = async ({
  packageRoot,
}: {
  packageRoot: string;
}) => {
  const require = createRequire(path.join(packageRoot, "package.json"));
  const npmPyodideRoot = path.dirname(require.resolve("pyodide/package.json"));

  const [runtimeLock, npmPackage, npmLock, pinnedWheels] = await Promise.all([
    readJson(
      path.resolve(
        packageRoot,
        "../../libs/@local/petrinaut-optimizer-core/python/runtime-lock.json",
      ),
    ),
    readJson(path.join(npmPyodideRoot, "package.json")),
    readJson(path.join(npmPyodideRoot, hostedLockFile)),
    readJson(path.join(packageRoot, "scripts/pyodide-wheels.json")),
  ]);

  const plan = planPyodideStaging({
    runtimeLock: runtimeLock as RuntimeLock,
    npmPyodideVersion: (npmPackage as { version: string }).version,
    npmLock: npmLock as NpmLock,
    pinnedWheels: pinnedWheels as Record<string, PinnedWheel>,
  });

  const pyodideRoot = path.join(packageRoot, "public/pyodide");
  const directory = path.join(pyodideRoot, plan.directory);
  await mkdir(directory, { recursive: true });
  await removeUnplannedFiles({
    pyodideRoot,
    directory: plan.directory,
    fileNames: plan.fileNames,
  });
  await Promise.all([
    ...coreFiles.map((file) =>
      copyFile(path.join(npmPyodideRoot, file), path.join(directory, file)),
    ),
    ...plan.wheels.map((wheel) => stageWheel(wheel, directory)),
    writeFile(
      path.join(directory, hostedLockFile),
      JSON.stringify(plan.hostedLock),
    ),
  ]);

  console.log(
    `Staged Pyodide ${plan.directory} with ${plan.wheels.length} wheels in ${path.relative(packageRoot, directory)}`,
  );
};
