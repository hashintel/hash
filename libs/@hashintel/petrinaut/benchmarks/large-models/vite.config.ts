import { createReadStream, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import MagicString from "magic-string";
import { defineConfig } from "vite";

import type { Connect, Plugin } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const here = fileURLToPath(new URL("./", import.meta.url));

/**
 * The folder of `.glb` files and scene descriptions the harness measures,
 * served under `/models/`. Models are hundreds of megabytes, so they are
 * prepared locally (see `prepare/`) and never committed.
 */
const modelsDirectory = resolve(
  process.env.LARGE_MODELS_DIR ?? resolve(here, "models"),
);
/** The decoders three ships for compressed files, which the viewer does not load. */
const threeLibs = resolve(
  dirname(createRequire(import.meta.url).resolve("three")),
  "../examples/jsm/libs",
);

const contentTypes: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

/** Serves the files of `directory` under `prefix`, uncached, with their length. */
const serveDirectory =
  (prefix: string, directory: string): Connect.NextHandleFunction =>
  (request, response, next) => {
    const [path = ""] = (request.url ?? "").split("?");
    if (!path.startsWith(prefix)) {
      next();
      return;
    }
    let file: string;
    let size: number;
    try {
      // `resolve` folds every `..`, so a path that leaves the directory no
      // longer starts with it. The separator keeps a sibling folder whose
      // name starts the same way out as well.
      file = resolve(directory, decodeURIComponent(path.slice(prefix.length)));
      const stats = file.startsWith(directory + sep)
        ? statSync(file)
        : undefined;
      if (!stats?.isFile()) {
        throw new Error("not a file of the directory");
      }
      size = stats.size;
    } catch {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Length", size);
    response.setHeader(
      "Content-Type",
      contentTypes[extname(file)] ?? "application/octet-stream",
    );
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    createReadStream(file)
      .on("error", () => response.destroy())
      .pipe(response);
  };

const middlewares = [
  serveDirectory("/models/", modelsDirectory),
  serveDirectory("/decoders/draco/", resolve(threeLibs, "draco/gltf")),
  serveDirectory("/decoders/basis/", resolve(threeLibs, "basis")),
];

/**
 * The lines of the viewer that read the harness's hooks (see `hooks.ts`).
 * Each names the text it replaces, and the build fails when the viewer no
 * longer holds it: a harness that silently measured the unpatched viewer
 * would report the prototype's limits as lifted.
 */
const patches: Record<string, [search: string, replacement: string][]> = {
  "/visualizer-scene/read-glb.ts": [
    [
      "export const maxModelBytes = 16 * 1024 * 1024;",
      "export const maxModelBytes = globalThis.__largeModels?.maxModelBytes ?? 16 * 1024 * 1024;",
    ],
    [
      "if (compression !== undefined) {",
      "if (compression !== undefined && !globalThis.__largeModels?.decoders) {",
    ],
  ],
  "/visualizer-scene/model-store.ts": [
    [
      "const loader = new GLTFLoader(manager);",
      "const loader = new GLTFLoader(manager);\nglobalThis.__largeModels?.configureLoader?.(loader);",
    ],
    [
      "const load = async (url: string): Promise<void> => {",
      "globalThis.__largeModels?.onModelStore?.({ parseModel });\nconst load = async (url: string): Promise<void> => {",
    ],
  ],
  "/visualizer-scene/scene-renderer.ts": [
    [
      "stage = { renderer, canvas, scene };",
      "stage = { renderer, canvas, scene };\n  globalThis.__largeModels?.onStage?.(stage);",
    ],
  ],
};

const hooksPlugin: Plugin = {
  name: "large-models-hooks",
  enforce: "pre",
  transform(code, id) {
    const file = Object.keys(patches).find((suffix) => id.endsWith(suffix));
    if (file === undefined) {
      return null;
    }
    const source = new MagicString(code);
    for (const [search, replacement] of patches[file] ?? []) {
      if (!code.includes(search)) {
        throw new Error(`large-models: ${file} no longer holds "${search}".`);
      }
      source.replace(search, replacement);
    }
    return {
      code: source.toString(),
      map: source.generateMap({
        source: id,
        includeContent: true,
        hires: true,
      }),
    };
  },
};

const modelsPlugin: Plugin = {
  name: "large-models-files",
  configureServer(server) {
    for (const middleware of middlewares) {
      server.middlewares.use(middleware);
    }
  },
  configurePreviewServer(server) {
    for (const middleware of middlewares) {
      server.middlewares.use(middleware);
    }
  },
};

export default defineConfig({
  root,
  plugins: [hooksPlugin, modelsPlugin],
  build: {
    outDir: "benchmarks/large-models/output",
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: { input: [resolve(here, "large-models.html")] },
  },
  server: { host: "127.0.0.1", port: 6030, strictPort: true },
  preview: { host: "127.0.0.1", port: 6031, strictPort: true },
});
