import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";

const pythonDirectory = new URL("../../python/", import.meta.url);
const outputDirectory = new URL("../dist/", import.meta.url);

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });
await cp(
  new URL("src/petrinaut_optimizer_core/", pythonDirectory),
  new URL("python/", outputDirectory),
  {
    recursive: true,
    filter: (source) => basename(source) !== "__pycache__",
  },
);
await copyFile(
  new URL("runtime-lock.json", pythonDirectory),
  new URL("runtime-lock.json", outputDirectory),
);

/**
 * The directory a host serves `pyodide-bundle/` from, which pages and the copy
 * step both read. It names the Pyodide version and every optimizer package's
 * version, sorted by name, so a tab opened before a deploy that changes any of
 * them asks for a directory that no longer exists and fails to load, rather
 * than mixing an old lock with new wheels.
 */
const runtimeLock = JSON.parse(
  await readFile(new URL("runtime-lock.json", pythonDirectory), "utf8"),
);
const directory = [
  `v${runtimeLock.pyodide}`,
  ...Object.entries(runtimeLock.packages)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, version]) => `${name}-${version}`),
].join("-");
await writeFile(
  new URL("pyodide-bundle.json", outputDirectory),
  `${JSON.stringify({ directory }, null, 2)}\n`,
);
