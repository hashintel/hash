import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defaultClientConditions, type UserConfig } from "vite";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

/** Aesop's own browser app, which its Vite config serves from its package. */
const aesopAppRoot = path.dirname(
  fs.realpathSync(
    createRequire(path.join(packageRoot, "package.json")).resolve(
      "@lunelson/aesop",
    ),
  ),
);

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The sandbox's Vite config: the library's React Compiler settings and source
 * condition, as its own `vite.config.ts` sets them for `serve`, with Aesop's
 * app left out of the compiler, and the PostCSS config beside this file.
 */
export default {
  plugins: [
    react({
      exclude: [
        /[\\/]node_modules[\\/]/,
        /[\\/]libs[\\/]@hashintel[\\/][^\\/]+[\\/]dist[\\/]/,
        new RegExp(`^${escapeRegExp(aesopAppRoot)}`),
      ],
      compiler: {
        target: "19",
        compilationMode: "infer",
        panicThreshold: "all_errors",
      },
    }),
  ],
  resolve: {
    conditions: ["@dev/source", ...defaultClientConditions],
  },
  css: {
    postcss: fileURLToPath(new URL(".", import.meta.url)),
  },
} satisfies UserConfig;
