import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defaultClientConditions, type UserConfig } from "vite";

/**
 * The library's React Compiler settings and source condition, as its own
 * `vite.config.ts` serves them, and the PostCSS config beside this file.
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
  resolve: { conditions: ["@dev/source", ...defaultClientConditions] },
  css: { postcss: fileURLToPath(new URL(".", import.meta.url)) },
} satisfies UserConfig;
