import { defineConfig } from "@pandacss/dev";

import { coreConfig } from "./panda.config";

export default defineConfig({
  ...coreConfig,
  outdir: "../ds-helpers/styled-system",
  include: [
    ...(coreConfig.include ?? []),
    "./src/preset/**/*.{ts,tsx}",
    "./.storybook/**/*.{ts,tsx}",
    "./docs/**/*.{ts,tsx}",
  ],
  exclude: [],
  staticCss: {
    css: [
      {
        properties: {
          colorPalette: [
            "neutral",
            "purple",
            "red",
            "pink",
            "orange",
            "yellow",
            "green",
            "blue",
            "status.info",
            "status.success",
            "status.warning",
            "status.error",
          ],
          textStyle: [
            "xxs",
            "xs",
            "sm",
            "base",
            "lg",
            "xl",
            "2xl",
            "3xl",
            "4xl",
          ],
          leading: ["tight", "normal", "loose"],
          roundness: ["none", "sm", "md", "lg", "xl"],
          density: ["compact", "normal", "comfortable"],
          focusVisibleRing: ["outside", "inside", "mixed"],
        },
      },
    ],
  },
});
