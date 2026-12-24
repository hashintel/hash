import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "@typescript/typescript6";
import { dts } from "rolldown-plugin-dts";
import { replacePlugin } from "rolldown/plugins";
import { defineConfig } from "vite";

const packageRoot = dirname(fileURLToPath(import.meta.url));
// The wrapper exposes the compiler API but does not contain its standard-library files.
const typescriptLibDirectory = dirname(ts.getDefaultLibFilePath({}));
// The visualizer language service bundles three of `@types/react`'s
// declaration files as text. `@types/react` exports only its entry points,
// and TypeScript rejects any import specifier starting with `@types/`
// (TS6137), so the files are reached through this alias instead.
const reactTypesDirectory = dirname(
  createRequire(import.meta.url).resolve("@types/react/package.json"),
);

export default defineConfig(({ command }) => ({
  resolve: {
    alias: {
      "@typescript/typescript6/lib": typescriptLibDirectory,
      "react-types": reactTypesDirectory,
    },
  },
  build: {
    lib: {
      entry: {
        index: resolve(packageRoot, "src/index.ts"),
        // Dedicated edge-safe entry exposing only the AI prompt + tool schemas.
        ai: resolve(packageRoot, "src/ai.ts"),
        // Node/tooling-only reusable model compiler. This depends on the
        // TypeScript-powered HIR compiler and must stay out of the main entry.
        "compiled-model": resolve(packageRoot, "src/compiled-model.ts"),
        // Node/tooling-only headless TypeScript diagnostics for a definition.
        diagnostics: resolve(packageRoot, "src/diagnostics.ts"),
        // Experimental: a net written as text. Nothing else in Core reads it.
        dsl: resolve(packageRoot, "src/dsl.ts"),
        // HIR compiler. Tooling loads TS6 as a dependency; the LSP worker bundles it.
        hir: resolve(packageRoot, "src/hir.ts"),
        // The language server, to run on the calling thread or in a worker
        // the host starts. Loads TS6 as a dependency, as ./hir does.
        "language-server": resolve(packageRoot, "src/language-server.ts"),
        // The view HIR visualizers lower to; builds on ./hir, same TS6 dependency.
        "view-hir": resolve(packageRoot, "src/view-hir.ts"),
        // Dependency-free instantiation of compiled HIR artifacts.
        "hir-runtime": resolve(packageRoot, "src/hir-runtime.ts"),
        optimization: resolve(packageRoot, "src/optimization/index.ts"),
        // Runs the Optuna study in a Pyodide worker; inlines the Python sources.
        "browser-optimization": resolve(
          packageRoot,
          "src/browser-optimization.ts",
        ),
        // Dependency-free entry: the selection vocabulary alone, for hosts that
        // validate selection in a route or a server function.
        selection: resolve(packageRoot, "src/selection.ts"),
        // Backend contract and selection. Separate entry so registering the
        // WebGPU backend does not drag the shader generator in with it: this
        // holds the contract and the worker-pool backend only.
        experiments: resolve(packageRoot, "src/experiments.ts"),
        // Experimental WebGPU compute backend. Separate entry: it is opt-in
        // and carries the whole shader generator, so it must stay out of the
        // main bundle and load only when a GPU experiment is requested.
        webgpu: resolve(packageRoot, "src/webgpu.ts"),
        "examples/index": resolve(packageRoot, "src/examples/index.ts"),
        "workers/event-simulation": resolve(
          packageRoot,
          "src/workers/event-simulation.ts",
        ),
        "workers/lsp": resolve(packageRoot, "src/workers/lsp.ts"),
        "workers/monte-carlo": resolve(
          packageRoot,
          "src/workers/monte-carlo.ts",
        ),
      },
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ["es"],
    },
    rolldownOptions: {
      external: [
        // Node consumers need the compiler's real built-ins, not Vite's browser stubs.
        "@typescript/typescript6",
        "elkjs",
        "immer",
        "js-yaml",
        "uuid",
        "vscode-languageserver-types",
        "zod",
      ],
    },
    sourcemap: true,
    minify: true,
    emptyOutDir: true,
  },

  // rolldown-plugin-dts emits declaration modules that Vite must not
  // transform as JavaScript. Setting this replaces Vite's default exclusions.
  oxc: {
    exclude: [/\.js$/, /\.d\.[cm]?ts$/],
  },

  define: {
    "process.versions": JSON.stringify({ pnp: undefined }),
  },

  worker: {
    plugins: () => [
      replacePlugin({
        "typeof window": '"undefined"',
        "typeof process": "'undefined'",
        "typeof process.versions.pnp": "'undefined'",
      }),
      replacePlugin(
        { "isNodeLikeSystem()": "false" },
        { delimiters: ["(?<!function )\\b", ""] },
      ),
    ],
  },

  plugins: [command === "build" && dts({ generator: "tsgo" })],

  experimental: {
    // A worker URL resolved against the importing module survives bundling by
    // a host: it becomes `new URL(<path>, import.meta.url)`, which the host's
    // bundler copies as an asset, where a page-relative path would 404.
    renderBuiltUrl: (filename) => {
      if (filename.includes(".worker")) {
        return { relative: true };
      }
      return filename;
    },
  },
}));
