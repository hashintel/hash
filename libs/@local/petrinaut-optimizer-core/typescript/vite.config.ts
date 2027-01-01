import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "vite";

const packageRoot = dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command }) => ({
  build: {
    lib: {
      // Inlines the Python sources from `../python`; the worker is its own file.
      entry: { index: resolve(packageRoot, "src/index.ts") },
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ["es"],
    },
    rolldownOptions: {
      external: [/^@hashintel\/petrinaut-core(?:\/|$)/, "uuid"],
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
