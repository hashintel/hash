#!/usr/bin/env node
/**
 * Usage: `copy-pyodide-bundle <destination>`, from a host that serves the
 * optimizer's Pyodide bundle, typically `copy-pyodide-bundle public/pyodide`.
 *
 * Replaces `<destination>` with a single directory, named by
 * `dist/pyodide-bundle.json`, holding exactly the files that
 * `pyodide-bundle-files.json` lists from `pyodide-bundle/`. A listed file that
 * is missing fails the copy.
 */
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

const [destination] = process.argv.slice(2);
if (destination === undefined || destination === "") {
  throw new Error("Usage: copy-pyodide-bundle <destination directory>");
}

const packageRoot = new URL("../", import.meta.url);
const readJson = async (file) =>
  JSON.parse(await readFile(new URL(file, packageRoot), "utf8"));

const [{ directory }, files] = await Promise.all([
  readJson("dist/pyodide-bundle.json"),
  readJson("pyodide-bundle-files.json"),
]);

const target = path.resolve(destination, directory);
await rm(destination, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await Promise.all(
  files.map((file) =>
    copyFile(
      new URL(`pyodide-bundle/${file}`, packageRoot),
      path.join(target, file),
    ),
  ),
);

console.log(`Copied ${files.length} files to ${target}`);
