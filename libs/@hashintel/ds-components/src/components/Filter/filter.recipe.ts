import { sva } from "@hashintel/ds-helpers/css";

import { formColors } from "../../util/form-color.recipe";
import { formSizes } from "../../util/form-size.recipe";

/**
 * Chip-like segmented shell: [property | operator ▾ | input…]. Each segment
 * draws its own real borders: top/bottom (plus the first segment's left and
 * the last segment's right, with the corner radii) read
 * `--filter-outer-border` and together form the chip's outline, while every
 * other segment's left border reads `--filter-divider` and draws the
 * internal hairline. The root only rounds/clips; hover and state changes
 * re-point the levers. The focus ring escapes the root's clip via
 * `:has(:focus-visible) { overflow: visible }` (a clip would swallow it).
 */
export const filterRecipe = sva({
  slots: [
    "root",
    "property",
    "trigger",
    "triggerLabel",
    "inputSlot",
    "input",
    "selectSlot",
    "separator",
    "remove",
    "errorTooltip",
    "errorRow",
    "errorIcon",
    "hintTrigger",
    "hintTooltip",
  ],
  base: {
    root: {
      ...formColors.base,
      display: "inline-flex",
      alignItems: "stretch",
      width: "[fit-content]",
      maxWidth: "[100%]",
      whiteSpace: "nowrap",
      background: "[color-mix(in srgb, {colors.white}, transparent 20%)]",
      fontWeight: "medium",
      borderRadius: "[var(--filter-radius)]",
      overflow: "clip",
      isolation: "isolate",
      "--filter-outer-border": "var(--form-border-color)",
      "--filter-divider": "var(--form-divider-color)",
      "--filter-remove-divider": "var(--form-divider-color)",
      "--filter-hover-border": "var(--form-border-color-hover)",
      "--filter-pressed-border": "var(--colors-neutral-s60)",
      "--filter-pressed-shadow": "inset 0 1px 2px rgba(0,0,0,0.03)",
      "--filter-input-hover-bg": "var(--colors-neutral-a10)",
      "--filter-ring": "var(--form-focus-ring-color)",
      "--filter-property-padding-x": "var(--filter-padding-x)",
      "--filter-input-padding-x": "var(--filter-padding-x)",
      "--filter-dropdown-max-width": "var(--dropdown-max-width, 500px)",
      _hover: {
        "--filter-outer-border": "var(--colors-neutral-s50)",
        "--filter-divider": "var(--colors-neutral-s50)",
        "--filter-remove-divider": "var(--colors-neutral-s50)",
      },
      "&:focus-within": {
        "--filter-outer-border": "var(--colors-neutral-s50)",
      },
      "&:has([data-part=remove]:hover:not(:disabled))": {
        "--filter-outer-border": "var(--filter-hover-border)",
      },
      "&:has(:focus-visible)": {
        overflow: "visible",
      },
      "&[data-focus-ring-suppressed]": {
        "--filter-ring": "transparent",
      },
    },
    property: {
      "--dropdown-max-width": "var(--filter-dropdown-max-width)",
      display: "block",
      overflow: "hidden",
      textOverflow: "ellipsis",
      flexShrink: "2",
      minWidth: "[4ch]",
      paddingInline: "var(--filter-property-padding-x)",
      paddingBlock: "var(--form-padding-y)",
      color: "var(--form-color)",
      borderBlock: "var(--form-border-width) solid var(--filter-outer-border)",
      borderInlineStart:
        "var(--form-border-width) solid var(--filter-outer-border)",
      borderStartStartRadius: "[var(--filter-radius)]",
      borderEndStartRadius: "[var(--filter-radius)]",
      transition: "[border-color var(--form-transition)]",
      "&:last-child": {
        borderInlineEnd:
          "var(--form-border-width) solid var(--filter-outer-border)",
        borderStartEndRadius: "[var(--filter-radius)]",
        borderEndEndRadius: "[var(--filter-radius)]",
      },
      "&:is(button)": {
        appearance: "none",
        display: "flex",
        alignItems: "center",
        position: "relative",
        cursor: "pointer",
        outline: "none",
        transition:
          "[background var(--form-transition), border-color var(--form-transition)]",
        "&:hover:not(:disabled)": {
          background: "neutral.a20",
          "--filter-outer-border": "var(--filter-hover-border)",
        },
        "&:hover:not(:disabled) + *": {
          "--filter-divider": "var(--filter-hover-border)",
          "--filter-remove-divider": "var(--filter-hover-border)",
        },
        "&[data-state=open], &[data-state=open]:hover": {
          boxShadow: "[var(--filter-pressed-shadow)]",
        },
        "&[data-state=open]": {
          background: "neutral.a15",
        },
        "&[data-state=open]:hover": {
          background: "neutral.a20",
        },
        "&[data-state=open]:not(:hover)": {
          "--filter-outer-border": "var(--filter-pressed-border)",
        },
        "&[data-state=open]:not(:hover) + *": {
          "--filter-divider": "var(--filter-pressed-border)",
          "--filter-remove-divider": "var(--filter-pressed-border)",
        },
        "&:focus-visible": {
          zIndex: "[1]",
        },
        "&:focus-visible::after": {
          content: '""',
          position: "absolute",
          inset: "0",
          borderRadius: "[calc(({radii.xs} + {radii.sm}) / 2)]",
          boxShadow: "[0 0 0 var(--form-focus-ring-width) var(--filter-ring)]",
          pointerEvents: "none",
        },
        "&:disabled": {
          cursor: "auto",
        },
      },
    },
    trigger: {
      "--dropdown-max-width": "var(--filter-dropdown-max-width)",
      appearance: "none",
      border: "none",
      background: "[transparent]",
      font: "inherit",
      color: "neutral.s80",
      fontWeight: "normal",
      display: "inline-flex",
      alignItems: "center",
      gap: "1",
      position: "relative",
      flexShrink: "2",
      minWidth: "[5ch]",
      "@supports (min-width: calc-size(max-content, min(size, 1ch)))": {
        minWidth: "[calc-size(max-content, min(size, 5ch))]",
      },
      "@supports (min-width: fit-content(1ch)) and (not (min-width: calc-size(max-content, min(size, 1ch))))":
        {
          minWidth: "[fit-content(5ch)]",
        },
      paddingInline: "var(--filter-padding-x)",
      paddingBlock: "var(--form-padding-y)",
      cursor: "pointer",
      outline: "none",
      "& svg": {
        flexShrink: "0",
      },
      borderBlock: "var(--form-border-width) solid var(--filter-outer-border)",
      borderInlineStart: "var(--form-border-width) solid var(--filter-divider)",
      transition:
        "[background var(--form-transition), border-color var(--form-transition)]",
      // A lone operator renders as a static span: same look, no interactivity
      "&[data-static]": {
        cursor: "auto",
      },
      "&:hover:not([data-static])": {
        background: "neutral.a20",
      },
      "&[data-state=open], &[data-state=open]:hover": {
        boxShadow: "[var(--filter-pressed-shadow)]",
      },
      "&[data-state=open]": {
        background: "neutral.a15",
      },
      "&[data-state=open]:hover": {
        background: "neutral.a20",
      },
      "&[data-state=open]:not(:hover)": {
        "--filter-divider": "var(--filter-pressed-border)",
        "--filter-outer-border": "var(--filter-pressed-border)",
      },
      "&[data-state=open]:not(:hover) + *": {
        "--filter-divider": "var(--filter-pressed-border)",
        "--filter-remove-divider": "var(--filter-pressed-border)",
      },
      "&:hover:not(:disabled):not([data-static])": {
        "--filter-divider": "var(--filter-hover-border)",
        "--filter-outer-border": "var(--filter-hover-border)",
      },
      "&:hover:not(:disabled):not([data-static]) + *": {
        "--filter-divider": "var(--filter-hover-border)",
        "--filter-remove-divider": "var(--filter-hover-border)",
      },
      "&:focus-visible": {
        zIndex: "[1]",
      },
      "&:focus-visible::after": {
        content: '""',
        position: "absolute",
        inset: "0",
        borderRadius: "[calc(({radii.xs} + {radii.sm}) / 2)]",
        boxShadow: "[0 0 0 var(--form-focus-ring-width) var(--filter-ring)]",
        pointerEvents: "none",
      },
      "&[data-placeholder]": {
        color: "neutral.s60",
      },
      "&:last-child": {
        borderInlineEnd:
          "var(--form-border-width) solid var(--filter-outer-border)",
        borderStartEndRadius: "[var(--filter-radius)]",
        borderEndEndRadius: "[var(--filter-radius)]",
      },
    },
    triggerLabel: {
      overflow: "hidden",
      textOverflow: "ellipsis",
      minWidth: "0",
    },
    inputSlot: {
      display: "inline-flex",
      minWidth: "0",
      alignItems: "stretch",
      borderBlock: "var(--form-border-width) solid var(--filter-outer-border)",
      borderInlineStart: "var(--form-border-width) solid var(--filter-divider)",
      transition:
        "[border-color var(--form-transition), background var(--form-transition)]",
      maxWidth: "[min(calc(32ch + 2 * var(--filter-input-padding-x)), 100%)]",
      "&:hover:not([data-disabled])": {
        "--filter-divider": "var(--filter-hover-border)",
        "--filter-outer-border": "var(--filter-hover-border)",
        background: "[var(--filter-input-hover-bg)]",
      },
      "&:hover:not([data-disabled]) + *": {
        "--filter-divider": "var(--filter-hover-border)",
        "--filter-remove-divider": "var(--filter-hover-border)",
      },
      "&:last-child": {
        borderInlineEnd:
          "var(--form-border-width) solid var(--filter-outer-border)",
        borderStartEndRadius: "[var(--filter-radius)]",
        borderEndEndRadius: "[var(--filter-radius)]",
      },
      "&:focus-within": {
        flexShrink: "0.01",
        background: "[transparent]",
      },
    },
    input: {
      appearance: "none",
      border: "none",
      background: "[transparent]",
      outline: "none",
      paddingInline: "var(--filter-input-padding-x)",
      paddingBlock: "var(--form-padding-y)",
      font: "inherit",
      color: "var(--form-color)",
      fieldSizing: "content",
      minWidth: "[calc(2 * var(--filter-input-padding-x) + 1ch)]",
      maxWidth: "[calc(32ch + 2 * var(--filter-input-padding-x))]",
      textOverflow: "ellipsis",
      _focus: {
        textAlign: "left",
        textOverflow: "clip",
      },
      "&::placeholder": {
        color: "[currentColor]",
        opacity: "[0.4]",
      },
      "&:disabled": {
        cursor: "auto",
      },
      "&::-webkit-outer-spin-button, &::-webkit-inner-spin-button": {
        display: "none",
      },
    },
    selectSlot: {
      "--dropdown-max-width": "var(--filter-dropdown-max-width)",
      position: "relative",
      "&:has(:focus-visible)": {
        zIndex: "[1]",
      },
      "&:has(:focus-visible)::after": {
        content: '""',
        position: "absolute",
        inset: "0",
        borderRadius: "[calc(({radii.xs} + {radii.sm}) / 2)]",
        boxShadow: "[0 0 0 var(--form-focus-ring-width) var(--filter-ring)]",
        pointerEvents: "none",
      },
      "&:has([data-part=trigger][data-state=open])": {
        background: "neutral.a15",
        boxShadow: "[var(--filter-pressed-shadow)]",
      },
      "&:has([data-part=trigger][data-state=open]):hover": {
        background: "neutral.a20",
      },
      "&:has([data-part=trigger][data-state=open]):not(:hover)": {
        "--filter-divider": "var(--filter-pressed-border)",
        "--filter-outer-border": "var(--filter-pressed-border)",
      },
      "&:has([data-part=trigger][data-state=open]):not(:hover) + *": {
        "--filter-divider": "var(--filter-pressed-border)",
        "--filter-remove-divider": "var(--filter-pressed-border)",
      },
      // Mirrors the text input's percentage-free cap: the slot's own
      // `min(…, 100%)` max-width is ignored while the root's fit-content
      // width is computed (percentages don't resolve during intrinsic
      // sizing), so without this the chip grows to the unclipped value.
      "& [data-part=trigger]": {
        paddingInline: "[var(--filter-input-padding-x)]",
        paddingBlock: "[var(--form-padding-y)]",
        minWidth: "[calc(2 * var(--filter-input-padding-x) + 1ch)]",
        maxWidth: "[calc(32ch + 2 * var(--filter-input-padding-x))]",
      },
    },
    separator: {
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      fontWeight: "normal",
      paddingInline: "var(--filter-padding-x)",
      paddingBlock: "var(--form-padding-y)",
      color: "neutral.s70",
      borderBlock: "var(--form-border-width) solid var(--filter-outer-border)",
      borderInlineStart: "var(--form-border-width) solid var(--filter-divider)",
      transition: "[border-color var(--form-transition)]",
    },
    remove: {
      appearance: "none",
      border: "none",
      background: "[transparent]",
      font: "inherit",
      color: "var(--form-color)",
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      position: "relative",
      paddingInline: "var(--filter-padding-x)",
      paddingBlock: "var(--form-padding-y)",
      cursor: "pointer",
      outline: "none",
      borderBlock: "var(--form-border-width) solid var(--filter-outer-border)",
      borderInlineStart:
        "var(--form-border-width) solid var(--filter-remove-divider)",
      transition:
        "[background var(--form-transition), border-color var(--form-transition)]",
      _hover: {
        background: "neutral.a20",
      },
      "&:hover:not(:disabled)": {
        "--filter-remove-divider": "var(--filter-hover-border)",
        "--filter-outer-border": "var(--filter-hover-border)",
      },
      "&:focus-visible": {
        zIndex: "[1]",
      },
      "&:focus-visible::after": {
        content: '""',
        position: "absolute",
        inset: "0",
        borderRadius: "[calc(({radii.xs} + {radii.sm}) / 2)]",
        boxShadow: "[0 0 0 var(--form-focus-ring-width) var(--filter-ring)]",
        pointerEvents: "none",
      },
      "&:last-child": {
        borderInlineEnd:
          "var(--form-border-width) solid var(--filter-outer-border)",
        borderStartEndRadius: "[var(--filter-radius)]",
        borderEndEndRadius: "[var(--filter-radius)]",
      },
    },
    // The error tooltip is portaled, so it inherits nothing from the root
    // (no `--filter-*` levers) and styles itself with direct tokens.
    errorTooltip: {
      display: "flex",
      flexDirection: "column",
      gap: "0.5",
      background: "white",
      color: "red.s50",
      fontFamily: "body",
      fontWeight: "normal",
      textStyle: "xs",
      maxWidth: "[300px]",
      paddingInline: "2",
      paddingBlock: "1",
      borderRadius: "md",
      border: "1px solid var(--colors-red-a20)",
      boxShadow: "[0 2px 6px rgba(0, 0, 0, 0.08)]",
      wordWrap: "break-word",
    },
    errorRow: {
      display: "flex",
      alignItems: "flex-start",
      gap: "1",
      minWidth: "0",
    },
    errorIcon: {
      flexShrink: "0",
      width: "[round(1em, 2px) !important]",
      minWidth: "[round(1em, 2px) !important]",
      height: "[round(1em, 2px) !important]",
      // Centres the icon on the first line of a wrapped message
      marginTop: "[calc((1lh - round(1em, 2px)) / 2)]",
    },
    hintTrigger: {
      display: "flex",
      alignItems: "stretch",
      minWidth: "0",
    },
    hintTooltip: {
      background: "white",
      color: "neutral.s80",
      fontFamily: "body",
      fontWeight: "normal",
      textStyle: "xs",
      maxWidth: "[260px]",
      paddingInline: "2",
      paddingBlock: "1",
      borderRadius: "md",
      border: "1px solid var(--colors-neutral-a40)",
      boxShadow: "[0 2px 6px rgba(0, 0, 0, 0.08)]",
      pointerEvents: "none",
    },
  },
  variants: {
    size: {
      xxs: {
        root: {
          ...formSizes.variants.sizes.xxs,
          "--filter-padding-x": "[5px]",
          "--filter-property-padding-x": "[5px]",
          "--filter-radius": "var(--radii-sm)",
        },
        errorTooltip: { textStyle: "xxs" },
        hintTooltip: { textStyle: "xxs" },
      },
      xs: {
        root: {
          ...formSizes.variants.sizes.xs,
          "--filter-padding-x": "[5px]",
          "--filter-property-padding-x": "var(--spacing-1\\.5)",
          "--filter-input-padding-x": "[7px]",
          "--filter-radius": "[calc(({radii.sm} + {radii.md}) / 2)]",
        },
        errorTooltip: { textStyle: "xxs" },
        hintTooltip: { textStyle: "xxs" },
      },
      sm: {
        root: {
          ...formSizes.variants.sizes.sm,
          "--filter-padding-x": "[7px]",
          "--filter-property-padding-x": "[7px]",
          "--filter-radius": "[calc(({radii.sm} + {radii.md}) / 2)]",
        },
      },
      md: {
        root: {
          ...formSizes.variants.sizes.md,
          "--filter-padding-x": "[11px]",
          "--filter-property-padding-x": "[9px]",
          "--filter-radius": "var(--radii-md)",
        },
      },
      lg: {
        root: {
          ...formSizes.variants.sizes.lg,
          "--filter-padding-x": "[11px]",
          "--filter-property-padding-x": "[11px]",
          "--filter-radius": "var(--radii-md)",
        },
        errorTooltip: { textStyle: "sm" },
        hintTooltip: { textStyle: "sm" },
      },
    },
    invalid: {
      true: {
        root: {
          ...formColors.variants.states.invalid,
          "--filter-divider": "var(--colors-red-s20)",
          "--filter-remove-divider": "var(--colors-red-s20)",
          "--filter-pressed-border": "var(--colors-red-s40)",
          _hover: {
            "--filter-outer-border": "var(--form-border-color)",
            "--filter-divider": "var(--colors-red-s20)",
            "--filter-remove-divider": "var(--colors-red-s20)",
          },
          "&:focus-within": {
            "--filter-outer-border": "var(--form-border-color)",
          },
        },
        property: { color: "red.s60" },
        trigger: {
          color: "red.s60",
          "&[data-placeholder]": { color: "red.s30" },
        },
        input: { color: "red.s60" },
        separator: { color: "red.s60" },
        remove: { color: "neutral.s90" },
      },
    },
    complete: {
      true: {
        root: {
          "&:not(:hover):not(:focus-within)": {
            "--filter-divider": "var(--colors-neutral-s30)",
          },
        },
      },
    },
    disabled: {
      true: {
        root: {
          _hover: {
            "--filter-outer-border": "var(--form-border-color)",
            "--filter-divider": "var(--form-divider-color)",
            "--filter-remove-divider": "var(--form-divider-color)",
          },
        },
        property: {
          color: "neutral.s60",
          background: "neutral.a15",
          "&:disabled": { background: "neutral.a15" },
        },
        trigger: {
          cursor: "auto",
          color: "neutral.s60",
          "&:is(:disabled, [data-disabled], [data-static])": {
            background: "neutral.a15",
          },
          _hover: { background: "neutral.a15" },
          "&[data-placeholder]": { color: "neutral.s50" },
        },
        input: { color: "neutral.s60" },
        inputSlot: { background: "neutral.a15" },
        selectSlot: { color: "neutral.s60" },
        separator: { color: "neutral.s50", background: "neutral.a15" },
      },
    },
  },
  compoundVariants: [
    {
      invalid: true,
      complete: true,
      css: {
        root: {
          "&:not(:hover):not(:focus-within)": {
            "--filter-divider": "var(--colors-red-s20)",
          },
        },
      },
    },
  ],
  defaultVariants: {
    size: "md",
    invalid: false,
    disabled: false,
    complete: false,
  },
});
