import { createRequire } from "node:module";

import { defineConfig, type Preset } from "@pandacss/dev";

import {
  resolvePandaBuildInfoPath,
  scopedThemeConfig,
} from "@hashintel/ds-components/preset";
import { petrinautPandaPreset } from "@hashintel/petrinaut/panda-preset";

/** Panda evaluates this config through CJS, so `__filename` is available here. */
const require = createRequire(__filename);

const scopedConfig = scopedThemeConfig(".petrinaut-root");

/**
 * The Petrinaut preset is deliberately untyped (see its doc comment); checked
 * against Panda's `Preset` here, as in Petrinaut's own config. Listed last,
 * as it is there, so that this app's stylesheet and the library's
 * `styles.css` are generated from one theme.
 */
const checkedPetrinautPandaPreset: Preset = petrinautPandaPreset as Preset;

const shippedBuildInfoPath = (packageName: string) =>
  resolvePandaBuildInfoPath(
    `${packageName}/panda.buildinfo.json`,
    require.resolve,
  );

/**
 * Generates the stylesheet behind `src/app.css`: every Panda rule the page
 * uses, from this app's own `css()` calls and from the style usage that
 * ds-components, ds-icons, Petrinaut and Brunch's client ship as build info.
 *
 * `@hashintel/petrinaut/styles.css` is imported before it for the library's
 * vendor CSS, and carries a prebuilt copy of the library's Panda rules. Panda
 * orders atomic rules (a `margin` shorthand before `margin-bottom`) within one
 * stylesheet only. A stylesheet holding just this app's rules would emit its
 * shorthands after the library's longhands and override them, so the
 * library's usage is compiled here too. This stylesheet then holds every rule
 * the library's components use, at a polyfilled layer specificity that is
 * never lower, and loaded last, its ordering decides the cascade.
 */
export default defineConfig({
  ...scopedConfig,
  presets: [...scopedConfig.presets, checkedPetrinautPandaPreset],
  // this order reproduces the rule order of the library's own stylesheet
  include: [
    shippedBuildInfoPath("@hashintel/ds-components"),
    shippedBuildInfoPath("@hashintel/ds-icons"),
    shippedBuildInfoPath("@hashintel/petrinaut"),
    shippedBuildInfoPath("@hashintel/brunch-agent"),
    "./src/**/*.{ts,tsx,js,jsx}",
  ],
  exclude: [],
  polyfill: true,
  importMap: "@hashintel/ds-helpers",
});
