import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { svgPlugins } from "./scripts/svg-plugins.ts";

export default defineConfig({
  // Storybook merges this config via @storybook/react-vite. Keep it limited to shared demo/build concerns.
  build: {
    cssMinify: "esbuild",
  },
  css: {
    postcss: "./postcss.config.cjs",
  },
  plugins: [
    ...svgPlugins(),
    react({
      compiler: {
        target: "19",
        compilationMode: "infer",
        panicThreshold: "all_errors",
      },
    }),
  ],
});
