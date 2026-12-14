import { cva } from "@hashintel/ds-helpers/css";

/**
 * Shared colours for form controls: TextInput, NumberInput, Select, TextArea,
 * Combobox and TagsInput read all of them, Filter and SegmentedControl a
 * subset. Internal — these CSS variables are NOT part of the public token API
 * and are not re-exported through `@hashintel/ds-components/tokens`.
 *
 * Recipes spread `formColors.base` into their outermost slot and the
 * `formColors.variants.states.<state>` blocks into the matching variants of
 * that slot. Each block re-points the names it lists:
 *
 *   state           | applies to
 *   ----------------+---------------------------------------------
 *   subtle          | the `subtle` field variant
 *   invalid         | invalid fields of either variant
 *   defaultInvalid  | invalid fields of the `default` variant only
 *   disabled        | disabled fields of either variant
 *   defaultDisabled | disabled fields of the `default` variant only
 *
 * A recipe's own state selectors then re-point a resting name from its
 * `-hover` / `-focus` counterpart (`"--form-bg": "var(--form-bg-hover)"`), so
 * every slot reads the resting name and gets the current value.
 *
 * Panda extracts the values through the `cva(formColors)` call below, as in
 * form-size.recipe.ts. Spread a block at the top level of a slot only: under
 * a selector its classes have no matching rules.
 */
export const formColors = {
  base: {
    "--form-bg": "colors.white",
    "--form-bg-hover": "colors.neutral.s10",
    "--form-bg-focus": "colors.white",
    "--form-color": "colors.fg.body",
    "--form-placeholder-color": "colors.neutral.s80",
    "--form-border-color": "colors.neutral.s40",
    "--form-border-color-hover": "colors.neutral.s80",
    "--form-border-color-focus": "colors.neutral.s40",
    "--form-divider-color": "colors.neutral.s40",
    "--form-focus-ring-color": "colors.neutral.a40",
    "--form-focus-ring-width": "1px",
    "--form-icon-color": "colors.fg.muted",
    "--form-icon-color-hover": "colors.fg.body",
    "--form-clear-color": "colors.neutral.s110",
    "--form-clear-color-hover": "colors.neutral.s125",
    "--form-clear-bg-focus": "colors.neutral.s30",
    "--form-affix-bg": "colors.neutral.s20",
    "--form-affix-bg-hover": "colors.neutral.s30",
    "--form-affix-bg-active": "colors.neutral.s40",
    "--form-affix-bg-focus": "colors.neutral.s25",
    "--form-affix-subtle-bg": "transparent",
    "--form-affix-color": "colors.fg.muted",
    "--form-affix-subtle-color": "colors.fg.muted",
    "--form-affix-button-color": "colors.fg.body",
    "--form-affix-button-color-hover": "colors.neutral.s120",
    "--form-affix-button-color-active": "colors.neutral.s125",
    "--form-affix-focus-ring-color": "colors.neutral.a80",
    "--form-transition": "0.15s ease",
  },
  variants: {
    states: {
      subtle: {
        "--form-bg": "transparent",
        "--form-bg-hover": "transparent",
        "--form-border-color": "transparent",
        "--form-border-color-hover": "colors.neutral.a40",
      },
      invalid: {
        "--form-border-color": "colors.red.s60",
        "--form-border-color-hover": "colors.red.s65",
        "--form-border-color-focus": "colors.red.s60",
        "--form-focus-ring-color": "colors.red.a60",
      },
      defaultInvalid: {
        "--form-bg-hover": "colors.red.s05",
      },
      disabled: {
        "--form-color": "colors.neutral.s80",
        "--form-icon-color": "colors.neutral.s80",
      },
      defaultDisabled: {
        "--form-bg": "colors.neutral.s20",
        "--form-border-color": "colors.neutral.s50",
      },
    },
  },
} as const;

// Do not use this export! As in form-size.recipe.ts, it only lets panda analyze and share these styles
export const formColorsRecipe = cva(formColors);
