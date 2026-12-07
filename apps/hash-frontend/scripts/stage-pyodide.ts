/**
 * Stages the Pyodide runtime that Petrinaut's in-browser optimizer loads into
 * `public/pyodide/v<version>/`, so the process page serves it from HASH's own
 * origin rather than from jsDelivr and PyPI.
 *
 * Versions come from the optimizer's own lock,
 * `libs/@local/petrinaut-optimizer-core/python/runtime-lock.json`:
 * - Pyodide's core files are copied from the npm `pyodide` package, which must
 *   be the version the lock names.
 * - The distribution packages the optimizer loads, and micropip, are fetched
 *   from jsDelivr's copy of the same distribution and checked against the
 *   `sha256` in npm `pyodide`'s `pyodide-lock.json`.
 * - The PyPI packages the optimizer installs with micropip are fetched from the
 *   URLs pinned in `pyodide-wheels.json` beside this script and checked against
 *   the `sha256` pinned there. They are added to the hosted
 *   `pyodide-lock.json`, from which micropip installs them.
 *
 * Any mismatch fails the step, so an optimizer upgrade breaks the build rather
 * than drifting. Wheels already staged with the right `sha256` are not fetched
 * again, and directories staged for other Pyodide versions are removed.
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
import { fileURLToPath } from "node:url";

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

/**
 * What to stage for the optimizer's runtime lock: the versioned directory,
 * the wheels to fetch, and the hosted `pyodide-lock.json` (npm's lock plus an
 * entry for each pinned wheel). Throws when the inputs disagree.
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

  return {
    directory: `v${runtimeLock.pyodide}`,
    wheels: [...distributionWheels, ...pinnedEntries.map(({ wheel }) => wheel)],
    hostedLock: {
      ...npmLock,
      packages: {
        ...npmLock.packages,
        ...Object.fromEntries(
          pinnedEntries.map(({ lockEntry }) => [lockEntry.name, lockEntry]),
        ),
      },
    },
  };
};

const sha256Of = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const readJson = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(file, "utf8"));

/** How long one wheel's download may take before staging fails. */
const fetchTimeoutMs = 60_000;

/**
 * Fetches a wheel into `directory` unless it is already there with the pinned
 * `sha256`. Throws, writing nothing, when the fetched body's `sha256` differs
 * from the pin or the download takes longer than `fetchTimeoutMs`.
 */
export const stageWheel = async (wheel: StagedWheel, directory: string) => {
  const target = path.join(directory, wheel.fileName);
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256Of(existing) === wheel.sha256) {
    return;
  }
  const signal = AbortSignal.timeout(fetchTimeoutMs);
  const bytes = await (async () => {
    const response = await fetch(wheel.url, { signal });
    if (!response.ok) {
      throw new Error(
        `Fetching ${wheel.url} failed with status ${response.status}`,
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  })().catch((error: unknown) => {
    if (signal.aborted) {
      throw new Error(
        `Fetching ${wheel.url} took longer than ${fetchTimeoutMs / 1000} s`,
        { cause: error },
      );
    }
    throw error;
  });
  const actual = sha256Of(bytes);
  if (actual !== wheel.sha256) {
    throw new Error(
      `${wheel.url} has sha256 ${actual}, but ${wheel.sha256} is pinned`,
    );
  }
  await writeFile(target, bytes);
};

/**
 * Removes every directory in `pyodideRoot` staged for a Pyodide version other
 * than `directory`, so a staging run never stores an old runtime in the task's
 * cache output. Anything not named `v<version>` stays.
 */
export const removeOtherVersions = async (
  pyodideRoot: string,
  directory: string,
) => {
  const entries = await readdir(pyodideRoot, { withFileTypes: true });
  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isDirectory() &&
          /^v\d+(?:\.\d+)*$/.test(entry.name) &&
          entry.name !== directory,
      )
      .map((entry) =>
        rm(path.join(pyodideRoot, entry.name), {
          recursive: true,
          force: true,
        }),
      ),
  );
};

const main = async () => {
  const packageRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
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
    readJson(path.join(npmPyodideRoot, "pyodide-lock.json")),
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
  await removeOtherVersions(pyodideRoot, plan.directory);
  await Promise.all([
    ...coreFiles.map((file) =>
      copyFile(path.join(npmPyodideRoot, file), path.join(directory, file)),
    ),
    ...plan.wheels.map((wheel) => stageWheel(wheel, directory)),
    writeFile(
      path.join(directory, "pyodide-lock.json"),
      JSON.stringify(plan.hostedLock),
    ),
  ]);

  console.log(
    `Staged Pyodide ${plan.directory} with ${plan.wheels.length} wheels in ${path.relative(packageRoot, directory)}`,
  );
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
