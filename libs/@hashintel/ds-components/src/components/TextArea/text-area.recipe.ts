import { sva } from "@hashintel/ds-helpers/css";

import { formColors } from "../../util/form-color.recipe";
import { formSizes } from "../../util/form-size.recipe";
import { formWidths } from "../../util/form-width.recipe";

export const textAreaRecipe = sva({
  slots: [
    "wrapper",
    "root",
    "subtleOverlay",
    "textarea",
    "readonly",
    "charCount",
  ],
  base: {
    wrapper: {
      // defines --form-min-width, referenced by `root`'s minWidth below
      ...formWidths.base,
      ...formColors.base,
      width: "[100%]",
      position: "relative",
      isolation: "isolate",
    },
    root: {
      width: "[100%]",
      maxWidth: "[100%]",
      minWidth: "var(--form-min-width)",
      minHeight:
        "[calc(round(var(--form-line-height) * var(--leading-factor, 1), 2px) + var(--form-padding-y) * 2 + var(--form-border-width) * 2)]",
      position: "relative",
      anchorName: "[--textarea-root]",
      overflow: "hidden",
      background: "[var(--form-bg)]",
      borderWidth: "var(--form-border-width)",
      borderStyle: "solid",
      borderColor: "[transparent]",
      borderRadius: "var(--base-input-border-radius)",
      transition:
        "[background var(--form-transition), border var(--form-transition)]",
    },
    subtleOverlay: {
      position: "absolute",
      positionAnchor: "[--textarea-root]",
      top: "[calc(anchor(--textarea-root top))]",
      left: "[calc(anchor(--textarea-root left) - var(--base-input-padding-x) + var(--form-border-width))]",
      width:
        "[calc(anchor-size(--textarea-root width) + var(--base-input-padding-x) - var(--form-border-width))]",
      height: "[calc(anchor-size(--textarea-root height))]",
      zIndex: "[-1]",
      borderRadius: "var(--base-input-border-radius)",
      border: "var(--form-border-width) solid var(--form-border-color)",
      background: "[var(--form-bg)]",
      pointerEvents: "none",
      transition:
        "[background var(--form-transition), border var(--form-transition)]",
    },
    textarea: {
      height: "[100%]",
      resize: "none",
      position: "relative",
      display: "block",
      width: "[100%]",
      paddingY: "var(--form-padding-y)",
      appearance: "none",
      outline: "0",
      border: "none",
      bg: "[inherit]",
      color: "[inherit]",
      borderRadius: "var(--base-input-border-radius)",
      fontFamily: "[inherit]",
      fontSize: "[inherit]",
      fontWeight: "[inherit]",
      lineHeight: "[inherit]",
      scrollbarWidth: "[thin]",
      _placeholder: { color: "var(--form-placeholder-color)" },
      _disabled: { cursor: "auto" },
    },
    readonly: {
      display: "block",
      // preserve the author's line breaks when the value is shown as text
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
    },
    charCount: {
      // match the (resized) width of the box so the right-aligned counter stays
      // flush with the field's right edge. anchor-size() is Chromium-only.
      width: "[anchor-size(--textarea-root width)]",
      position: "absolute",
      paddingTop: "1",
    },
  },
  variants: {
    variant: {
      default: {
        root: {
          borderColor: "var(--form-border-color)",
          color: "var(--form-color)",
          "&:not(.layer-style_disabled):hover": {
            "--form-bg": "var(--form-bg-hover)",
            "--form-border-color": "var(--form-border-color-hover)",
          },
          "&:focus-within:not(.layer-style_disabled)": {
            outline:
              "[var(--form-focus-ring-width) solid var(--form-focus-ring-color)]",
          },
          "&:focus-within:not(.layer-style_disabled):not(:hover)": {
            "--form-bg": "var(--form-bg-focus)",
            "--form-border-color": "var(--form-border-color-focus)",
          },
        },
        textarea: {
          paddingLeft: "var(--base-input-padding-x)",
          paddingRight: "var(--base-input-padding-right)",
        },
      },
      subtle: {
        wrapper: {
          ...formColors.variants.states.subtle,
          // hovering the box (not the character counter) shows the subtle border
          "&:has([data-part='textarea-box']:not(.layer-style_disabled):hover):not(:focus-within)":
            {
              "--form-bg": "var(--form-bg-hover)",
              "--form-border-color": "var(--form-border-color-hover)",
            },
          // focusing the textarea fills the background and shows the border
          "&:focus-within": {
            "--form-bg": "var(--form-bg-focus)",
            "--form-border-color": "var(--form-border-color-focus)",
          },
        },
        root: {
          background: "[transparent]",
        },
        textarea: {
          paddingRight: "[calc(var(--base-input-padding-x) * 3 / 4)]",
        },
      },
    },
    size: {
      xxs: {
        wrapper: {
          ...formSizes.variants.sizes.xxs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.xxs.textStyle },
      },
      xs: {
        wrapper: {
          ...formSizes.variants.sizes.xs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.xs.textStyle },
      },
      sm: {
        wrapper: {
          ...formSizes.variants.sizes.sm,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.2.5",
          "--base-input-padding-right": "spacing.2",
        },
        readonly: { textStyle: formSizes.variants.sizes.sm.textStyle },
      },
      md: {
        wrapper: {
          ...formSizes.variants.sizes.md,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.3",
          "--base-input-padding-right": "spacing.2",
        },
        readonly: { textStyle: formSizes.variants.sizes.md.textStyle },
      },
      lg: {
        wrapper: {
          ...formSizes.variants.sizes.lg,
          "--base-input-border-radius": "radii.xl",
          "--base-input-padding-x": "spacing.3.5",
          "--base-input-padding-right": "spacing.2.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.lg.textStyle },
      },
    },
    invalid: {
      true: {
        wrapper: { ...formColors.variants.states.invalid },
      },
    },
    disabled: {
      true: {
        wrapper: { ...formColors.variants.states.disabled },
        root: {
          ...({ layerStyle: "disabled" } as Record<string, string>),
          cursor: "auto",
        },
      },
    },
    align: {
      left: { textarea: { textAlign: "start" } },
      center: {
        textarea: { textAlign: "center" },
        readonly: { textAlign: "center" },
      },
      right: {
        textarea: { textAlign: "end" },
        readonly: { textAlign: "end" },
      },
    },
    resize: {
      none: { root: { resize: "none" } },
      vertical: { root: { resize: "vertical" } },
      horizontal: { root: { resize: "horizontal" } },
      both: { root: { resize: "both" } },
    },
    autoResize: {
      // grow to fit content; the browser handles this natively via field-sizing
      true: { textarea: { fieldSizing: "content" } },
      false: {},
    },
    includeCharCountHeight: {
      // a manual hack - could possibly fix this properly with some clever flex/grid positioning on the wrapper element
      true: { wrapper: { paddingBottom: "[calc(var(--spacing-1) + 10px)]" } },
    },
  },
  compoundVariants: [
    {
      variant: "subtle",
      size: "xxs",
      css: { wrapper: { "--base-input-padding-x": "spacing.2" } },
    },
    {
      variant: "subtle",
      size: "xs",
      css: { wrapper: { "--base-input-padding-x": "spacing.2" } },
    },
    {
      variant: "subtle",
      size: "sm",
      css: { wrapper: { "--base-input-padding-x": "spacing.2" } },
    },
    {
      variant: "subtle",
      size: "md",
      css: { wrapper: { "--base-input-padding-x": "spacing.2" } },
    },
    {
      variant: "subtle",
      size: "lg",
      css: { wrapper: { "--base-input-padding-x": "spacing.2" } },
    },
    {
      variant: "default",
      disabled: true,
      css: {
        wrapper: { ...formColors.variants.states.defaultDisabled },
      },
    },
    {
      variant: "subtle",
      disabled: true,
      css: {
        root: {
          color: "var(--form-color)",
        },
      },
    },
    {
      variant: "default",
      invalid: true,
      css: {
        wrapper: { ...formColors.variants.states.defaultInvalid },
      },
    },
  ],
  defaultVariants: {
    variant: "default",
    size: "md",
    align: "left",
    resize: "both",
    autoResize: false,
    includeCharCountHeight: false,
  },
});
