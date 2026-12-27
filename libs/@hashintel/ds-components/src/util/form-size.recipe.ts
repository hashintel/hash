import { cva } from "@hashintel/ds-helpers/css";

/**
 * Shared per-size style values for sized form-input components
 * (Button, TextInput, …). Internal — these CSS variables are NOT part of
 * the public token API and are not re-exported through
 * `@hashintel/ds-components/tokens`.
 *
 * Recipes spread `formSizeRecipeConfig.variants.size.<size>` into their own
 * size variants — same pattern as `inputRecipeConfig` is consumed by
 * `combobox.recipe.ts`. Panda extracts the literal values via the
 * `cva(formSizeRecipeConfig)` call below, so the atomic CSS classes for
 * each property are emitted to the stylesheet and reused by every recipe
 * that spreads from this config.
 *
 *   size | textStyle | --form-line-height | --form-padding-y                    | height | --base-input-connector-width
 *   -----+-----------+--------------------+-------------------------------------+--------+-----------------------------
 *   xxs  | xs        | 16px               | spacing.0.5 / 2 (1px)               | 20px   | 5px
 *   xs   | xs        | 16px               | (spacing.0.5 + spacing.1) / 2 (3px) | 24px   | 6px
 *   sm   | sm        | 18px               | (spacing.0.5 + spacing.1) / 2 (3px) | 26px   | 8px
 *   md   | base      | 20px               | spacing.1 (4px)                     | 30px   | 10px
 *   lg   | lg        | 22px               | (spacing.1 + spacing.1.5) / 2 (5px) | 34px   | 12px
 *
 * `--form-border-width` is `1px` for every size. The line-height matches
 * the corresponding `textStyle` definition; call sites multiply it by
 * `var(--leading-factor)` and round to 2px, as the text styles do, so the
 * global leading utility still applies.
 *
 * The height of a control is its line height, its padding above and below,
 * and its two borders. Each padding is what the height leaves once the line
 * height and the borders are taken out. It is a spacing token, half of one,
 * or the mean of the two around it where the scale has no such step, so it
 * scales with `--density-factor`.
 */
export const formSizes = {
  variants: {
    sizes: {
      xxs: {
        textStyle: "xs",
        "--form-border-width": "1px",
        "--form-padding-y": "calc(var(--spacing-0\\.5) / 2)",
        "--form-line-height": "16px",
        "--base-input-connector-width": "5px",
      },
      xs: {
        textStyle: "xs",
        "--form-border-width": "1px",
        "--form-padding-y":
          "calc((var(--spacing-0\\.5) + var(--spacing-1)) / 2)",
        "--form-line-height": "16px",
        "--base-input-connector-width": "6px",
      },
      sm: {
        textStyle: "sm",
        "--form-border-width": "1px",
        "--form-padding-y":
          "calc((var(--spacing-0\\.5) + var(--spacing-1)) / 2)",
        "--form-line-height": "18px",
        "--base-input-connector-width": "8px",
      },
      md: {
        textStyle: "base",
        "--form-border-width": "1px",
        "--form-padding-y": "spacing.1",
        "--form-line-height": "20px",
        "--base-input-connector-width": "10px",
      },
      lg: {
        textStyle: "lg",
        "--form-border-width": "1px",
        "--form-padding-y":
          "calc((var(--spacing-1) + var(--spacing-1\\.5)) / 2)",
        "--form-line-height": "22px",
        "--base-input-connector-width": "12px",
      },
    },
  },
} as const;

// Do not use this export! We only need to export this as a recipe for panda to be able to properly analyze and share styles
export const formSizesRecipe = cva(formSizes);

/**
 * Shared per-size values for inline input elements: the loading spinner,
 * clear button and edit icon that sit inside a field, at the end of its text.
 * Recipes spread `formInlineElements.variants.sizes.<size>` into their size
 * variants next to `formSizes`. Internal, like the variables above.
 *
 * Every element is a square box of `--form-inline-size` with its glyph
 * centred. The first one sits `--form-inline-edge` inside the field's border
 * (or its suffix), and `--form-inline-gap` separates it from the next element,
 * from Select's arrow and from the text it overlays.
 *
 *   size | --form-inline-size | --form-inline-edge | --form-inline-gap
 *   -----+--------------------+--------------------+------------------
 *   xxs  | 12px               | spacing.1.5        | spacing.1 (4px)
 *   xs   | 12px               | spacing.1.5        | spacing.1.5 (6px)
 *   sm   | 16px               | spacing.2          | spacing.1 x 1.25 (5px)
 *   md   | 16px               | spacing.2          | spacing.2 (8px)
 *   lg   | 20px               | spacing.2.5        | spacing.1.5 (6px)
 *
 * The size is the icon step for the field's text, with 20px at `lg` as in
 * Button (24px reads oversized). The edge spacing equals the text's own end
 * padding. The subtle variants override it with their frame's padding, which
 * keeps elements flush with the text box.
 */
export const formInlineElements = {
  variants: {
    sizes: {
      xxs: {
        "--form-inline-size": "12px",
        "--form-inline-edge": "spacing.1.5",
        "--form-inline-gap": "spacing.1",
      },
      xs: {
        "--form-inline-size": "12px",
        "--form-inline-edge": "spacing.1.5",
        "--form-inline-gap": "spacing.1.5",
      },
      sm: {
        "--form-inline-size": "16px",
        "--form-inline-edge": "spacing.2",
        "--form-inline-gap": "calc(var(--spacing-1) * 1.25)",
      },
      md: {
        "--form-inline-size": "16px",
        "--form-inline-edge": "spacing.2",
        "--form-inline-gap": "spacing.2",
      },
      lg: {
        "--form-inline-size": "20px",
        "--form-inline-edge": "spacing.2.5",
        "--form-inline-gap": "spacing.1.5",
      },
    },
  },
} as const;

// Do not use this export! As above, it only lets panda analyze and share these styles
export const formInlineElementsRecipe = cva(formInlineElements);
