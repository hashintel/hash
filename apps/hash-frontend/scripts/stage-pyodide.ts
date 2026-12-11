/**
 * Stages the process page optimizer's Pyodide runtime into `public/pyodide/`:
 * the package's `build:pyodide` script. `./stage-pyodide/pyodide-staging.ts`
 * holds what it does and its tests.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stagePyodide } from "./stage-pyodide/pyodide-staging.ts";

await stagePyodide({
  packageRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
});
