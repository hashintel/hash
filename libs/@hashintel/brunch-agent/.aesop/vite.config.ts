import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defaultClientConditions, type UserConfig } from "vite";

/**
 * The sandbox's Vite config: the library's React Compiler settings and source
 * condition, as its own `vite.config.ts` sets them for `serve`, with installed
 * packages, Aesop's app among them, left out of the compiler, and the PostCSS
 * config beside this file.
 */
export default {
  plugins: [
    react({
      exclude: [
        /[\\/]node_modules[\\/]/,
        /[\\/]libs[\\/]@hashintel[\\/][^\\/]+[\\/]dist[\\/]/,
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
