/* PLACEHOLDER IMPORTED FROM @park-ui/preset */

import { defineSemanticTokens } from "@pandacss/dev";

export const shadows = defineSemanticTokens.shadows({
  xs: {
    value: {
      _light:
        "0px 1px 2px {colors.neutral.a60}, 0px 0px 1px {colors.neutral.a70}",
      _dark:
        "0px 1px 1px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  sm: {
    value: {
      _light:
        "0px 2px 4px {colors.neutral.a40}, 0px 0px 1px {colors.neutral.a40}",
      _dark:
        "0px 2px 4px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  md: {
    value: {
      _light:
        "0px 4px 8px {colors.neutral.a40}, 0px 0px 1px {colors.neutral.a40}",
      _dark:
        "0px 4px 8px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  lg: {
    value: {
      _light:
        "0px 8px 16px {colors.neutral.a40}, 0px 0px 1px {colors.neutral.a40}",
      _dark:
        "0px 8px 16px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  xl: {
    value: {
      _light:
        "0px 16px 24px {colors.neutral.a40}, 0px 0px 1px {colors.neutral.a40}",
      _dark:
        "0px 16px 24px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  "2xl": {
    value: {
      _light:
        "0px 24px 40px {colors.neutral.a40}, 0px 0px 1px {colors.neutral.a40}",
      _dark:
        "0px 24px 40px color-mix(in srgb, {colors.black}, transparent 40%), 0px 0px 1px inset {colors.neutral.a80}",
    },
  },
  inset: {
    value: {
      _light: "inset 8px 0 12px -8px {colors.neutral.a40}",
      _dark:
        "inset 8px 0 12px -8px color-mix(in srgb, {colors.black}, transparent 60%)",
    },
  },
});
