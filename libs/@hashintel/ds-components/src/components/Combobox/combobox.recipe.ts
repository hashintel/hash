import { cva, sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";
import { formInlineElements, formSizes } from "../../util/form-size.recipe";
import { formWidths } from "../../util/form-width.recipe";

// Shared by the preset width variants (duplicated in base-input.recipe.ts and
// select.recipe.ts — Panda can only extract same-file spreads): the wrapper
// holds the preset against flex siblings but yields to containers narrower
// than it.
const presetWidthWrapper = {
  maxWidth: "[100%]",
  minWidth: "[max(var(--form-min-width), min(var(--form-width), 100%))]",
} as const;
const presetWidthFrame = {
  width: "[fit-content]",
  maxWidth: "[100%]",
  minWidth: "var(--form-min-width)",
} as const;

const presetWidthContent = {
  flex: "[1 1 auto]",
  width: "var(--form-width)",
  maxWidth: "var(--form-width)",
} as const;

const clearRoomInOwnWidth = {
  "&:has(> [data-part='clear']:not([data-hidden]))::after": {
    content: '""',
    flex: "[0 0 var(--clear-room)]",
    maxWidth: "[0%]",
  },
  "&:focus-within:has(> [data-part='clear']:not([data-hidden]))::after": {
    maxWidth: "[none]",
  },
} as const;

export const comboboxDropdownRecipe = cva({
  base: {
    // At least as wide as the input's visible box, growing to fit item
    // content up to 18rem. !important beats the SelectableList content
    // min-width (140px).
    ...formWidths.base,
    "--combobox-list-reference-width":
      "calc(var(--reference-width) + var(--combobox-list-anchor-inset, 0px) * 2)",
    width: "[fit-content]",
    minWidth:
      "[max(var(--combobox-list-reference-width), var(--form-min-width)) !important]",
    "--selectable-list-default-max-width":
      "max(var(--combobox-list-reference-width), 18rem)",
    marginLeft: "[calc(-1 * var(--combobox-list-anchor-inset, 0px))]",
    // Items need the same inter-item gap as Menu lists so that adjacent
    // highlight-style selections read as separate rows (matches multi Select)
    "& [data-part='item'] + [data-part='item']": {
      marginTop: "[1px]",
    },
  },
  variants: {
    variant: {
      default: {},
      subtle: {
        // A subtle input's visible box (its hover/focus ::before) extends one
        // padding-x beyond the anchor rect on each side; widen and shift the
        // list by the same inset. Matches the subtle input's
        // --base-input-padding-x, which is spacing.2 at every size.
        "--combobox-list-anchor-inset": "spacing.2",
      },
    },
    // The multiple combobox renders its own frame, whose subtle overlay hugs
    // the anchor rect (±1px) instead of extending by a padding-x.
    multi: {
      true: {},
    },
  },
  compoundVariants: [
    {
      variant: "subtle",
      multi: true,
      css: {
        "--combobox-list-anchor-inset": "[1px]",
      },
    },
  ],
  defaultVariants: {
    variant: "default",
  },
});

// The default "commit typed text" option row: a plus icon beside the raw
// input, the icon one size smaller than a regular item icon.
export const comboboxNewValueOptionRecipe = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: "1.5",
  },
});

export const comboboxChipContentRecipe = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    minWidth: "0",
  },
});

export const comboboxMultiRecipe = sva({
  slots: [
    "wrapper",
    "frame",
    "content",
    "row",
    "customSelection",
    "clear",
    "clearIcon",
    "hideClear",
    "loading",
    "readonly",
    "formMirror",
  ],
  base: {
    wrapper: {
      ...formWidths.base,
      display: "inline-flex",
      position: "relative",
      "--clear-size": "round(0.625em, 2px)",
    },
    frame: {
      display: "flex",
      alignItems: "center",
      cursor: "text",
      width: "[100%]",
      minWidth: "var(--form-min-width)",
      position: "relative",
      background: "[var(--base-input-background-color)]",
      borderWidth: "var(--form-border-width)",
      borderStyle: "solid",
      borderColor: "[transparent]",
      borderRadius: "var(--base-input-border-radius)",
      transition: "[background 0.15s ease, border 0.15s ease]",
      "--base-input-background-color": "var(--colors-white)",
      "--base-input-focus-color": "var(--colors-neutral-s40)",
      "--base-input-border-color": "var(--colors-neutral-s40)",
      "--base-input-border-hover-color": "var(--colors-neutral-s80)",
      "--caret-slot":
        "calc(var(--before-input-inset, var(--spacing-1)) + var(--caret-gap-boost, 0px) + 1px)",
      "&:not(.layer-style_disabled):hover [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
      },
      "&:focus-within [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
        _before: {
          display: "none",
        },
      },
      // The row's inline input — the combobox and tags-input machines both
      // stamp data-part="input" on the shared element.
      "& input[data-part='input']": {
        paddingY: "var(--form-padding-y)",
      },
      "& input[data-part='input']:not(:first-child)": {
        marginLeft:
          "[calc(var(--before-input-inset, var(--spacing-1)) - var(--overflow-row-gap, var(--spacing-1)) + var(--caret-gap-boost, 0px))]",
      },
      "& > [data-part='adornment-text']": {
        alignSelf: "stretch",
      },
      "& > [data-part='adornment-button']": {
        alignSelf: "stretch",
      },
    },
    content: {
      position: "relative",
      display: "flex",
      alignItems: "center",
      flex: "1",
      minWidth: "0",
      "--clear-edge-offset": "var(--form-inline-edge)",
      "--clear-room":
        "calc(var(--form-inline-size) + var(--clear-edge-offset) + var(--form-inline-gap) - var(--content-pad-x, 0px))",
    },
    row: {
      flex: "1",
      minWidth: "0",
    },
    customSelection: {
      display: "flex",
      alignItems: "center",
      minWidth: "0",
      flex: "[0 1 auto]",
      marginRight: "1",
    },
    clear: {
      position: "absolute",
      zIndex: "[1]",
      right: "var(--clear-edge-offset)",
      width: "var(--form-inline-size)",
      height: "var(--form-inline-size)",
      boxSizing: "border-box",
      padding: "0",
      flex: "none",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      opacity: "0",
      visibility: "hidden",
      transition: "[opacity 0.08s ease]",
      color: "neutral.s110",
      cursor: "pointer",
      _hover: { color: "neutral.s125" },
      _focus: { _after: { background: "neutral.s30" }, outline: "none" },
      _before: {
        content: "'\\200B'",
        position: "absolute",
        paddingY: "[var(--form-padding-y)]",
        left: "[calc(-1 * (var(--form-inline-gap) + var(--clear-backdrop-fade, 16px)))]",
        right: "[calc(-1 * var(--clear-edge-offset))]",
        maskImage:
          "[linear-gradient(to right, transparent, #000 var(--clear-backdrop-fade, 16px))]",
        background: "[var(--base-input-background-color)]",
        zIndex: "[-2]",
        borderRightRadius: "var(--base-input-border-radius)",
        pointerEvents: "none",
      },
      _after: {
        content: "''",
        position: "absolute",
        borderRadius: "full",
        inset: "[-2px]",
        zIndex: "[-1]",
      },
    },
    clearIcon: {
      width: "var(--clear-size)",
      height: "var(--clear-size)",
      overflow: "visible",
      strokeWidth: "1px",
    },
    hideClear: {
      visibility: "hidden !important",
    },
    loading: {
      alignSelf: "center",
      paddingRight: "var(--form-inline-edge)",
      position: "relative",
      "& > svg": { "--loading-spinner-size": "var(--form-inline-size)" },
    },
    readonly: {
      display: "inline",
    },
    formMirror: srOnly,
  },
  variants: {
    variant: {
      default: {
        frame: {
          borderColor: "var(--base-input-border-color)",
          color: "fg.body",
          "&:not(.layer-style_disabled):hover": {
            borderColor: "var(--base-input-border-hover-color)",
            "--base-input-background-color": "var(--colors-neutral-s10)",
            "& [data-part='connector']": {
              color: "var(--base-input-border-hover-color)",
            },
          },
          "&:focus-within:not(.layer-style_disabled)": {
            outline: "[1px solid var(--base-input-focus-color)]",
          },
        },
      },
      subtle: {
        frame: {
          "--base-input-border-hover-color": "var(--colors-neutral-a40)",
          "--base-input-background-color": "transparent",
          "--form-inline-edge": "var(--base-input-padding-right)",
          // Unlike BaseInput's subtle overlay (±1 padding-x), this one hugs
          // the frame on every side: the chip row carries its own horizontal
          // inset (--before-input-inset, tuned per size to equal the vertical
          // chip gap), so extending further would leave the box visibly wider
          // than it is tall.
          _before: {
            content: '""',
            position: "absolute",
            inset: "[-1px]",
            borderRadius: "var(--base-input-border-radius)",
            border: "1px solid transparent",
            pointerEvents: "none",
            background: "[var(--base-input-background-color)]",
            transition: "[background 0.15s ease, border 0.15s ease]",
          },
          // BaseInput's subtle slots pull adornments out into its extended
          // overlay; this overlay hugs the frame, so they stay put
          // (!important: the pull has equal specificity, and plain overrides
          // would fall back to extraction order).
          "& > [data-part='adornment-text'], & > [data-part='adornment-button']":
            {
              left: "[0px !important]",
              right: "[0px !important]",
            },
          // The overlay clear's backdrop paints the field background, which
          // subtle leaves transparent — mask the row's content out from under
          // the button instead. Only while the button overlays: focused the
          // row stops short of it, and a hidden button (data-hidden) covers
          // nothing.
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) [data-scope='tags-input'][data-part='root']":
            {
              "--clear-mask-span":
                "[calc(var(--clear-edge-offset) + var(--form-inline-size) + var(--form-inline-gap) - var(--content-pad-x, 0px))]",
              maskImage:
                "[linear-gradient(to right, black, black calc(100% - var(--clear-mask-span) - var(--clear-backdrop-fade, 13px)), transparent calc(100% - var(--clear-mask-span)))]",
            },
          "&:not(.layer-style_disabled):hover": {
            _before: {
              borderColor: "var(--base-input-border-hover-color)",
            },
          },
          "&:focus-within:not(.layer-style_disabled)": {
            "--base-input-background-color": "var(--colors-white)",
            _before: {
              borderColor: "var(--base-input-border-color)",
            },
          },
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
          ...formInlineElements.variants.sizes.xxs,
          "--clear-backdrop-fade": "7px",
          "--caret-gap-boost": "1px",
          "--before-input-inset": "2px",
          "--overflow-row-gap": "3px",
        },
        readonly: { textStyle: formSizes.variants.sizes.xxs.textStyle },
      },
      xs: {
        wrapper: {
          ...formSizes.variants.sizes.xs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
          ...formInlineElements.variants.sizes.xs,
          "--clear-backdrop-fade": "8px",
          "--caret-gap-boost": "1px",
          "--before-input-inset": "1.6px",
          "--overflow-row-gap": "4px",
        },
        readonly: { textStyle: formSizes.variants.sizes.xs.textStyle },
      },
      sm: {
        wrapper: {
          ...formSizes.variants.sizes.sm,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.2.5",
          "--base-input-padding-right": "spacing.2",
          ...formInlineElements.variants.sizes.sm,
          "--clear-backdrop-fade": "10px",
          "--caret-gap-boost": "1px",
          "--before-input-inset": "2.2px",
          "--overflow-row-gap": "5px",
        },
        readonly: { textStyle: formSizes.variants.sizes.sm.textStyle },
      },
      md: {
        wrapper: {
          ...formSizes.variants.sizes.md,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.3",
          "--base-input-padding-right": "spacing.2",
          ...formInlineElements.variants.sizes.md,
          "--clear-backdrop-fade": "13px",
          "--caret-gap-boost": "1px",
          "--before-input-inset": "3px",
          "--overflow-row-gap": "6px",
        },
        readonly: { textStyle: formSizes.variants.sizes.md.textStyle },
      },
      lg: {
        wrapper: {
          ...formSizes.variants.sizes.lg,
          "--base-input-border-radius": "radii.xl",
          "--base-input-padding-x": "spacing.3.5",
          "--base-input-padding-right": "spacing.2.5",
          ...formInlineElements.variants.sizes.lg,
          "--clear-backdrop-fade": "16px",
          "--before-input-inset": "5px",
          "--overflow-row-gap": "7px",
        },
        readonly: { textStyle: formSizes.variants.sizes.lg.textStyle },
      },
    },
    invalid: {
      true: {
        frame: {
          "--base-input-focus-color": "var(--colors-red-s60)",
          "--base-input-border-color": "var(--colors-red-s60)",
          "--base-input-border-hover-color": "var(--colors-red-s65)",
        },
      },
    },
    disabled: {
      true: {
        frame: {
          ...({ layerStyle: "disabled" } as Record<string, string>),
          cursor: "auto",
        },
        row: {
          opacity: "[0.6]",
          filter: "[grayscale(1)]",
        },
        customSelection: {
          opacity: "[0.6]",
          filter: "[grayscale(1)]",
        },
      },
    },
    width: {
      xs: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.xs },
        frame: presetWidthFrame,
        content: presetWidthContent,
      },
      sm: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.sm },
        frame: presetWidthFrame,
        content: presetWidthContent,
      },
      md: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.md },
        frame: presetWidthFrame,
        content: presetWidthContent,
      },
      lg: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.lg },
        frame: presetWidthFrame,
        content: presetWidthContent,
      },
      fullWidth: {
        wrapper: {
          ...formWidths.variants.widths.fullWidth,
          width: "[100%]",
        },
        frame: {
          width: "[100%]",
        },
      },
      fitContent: {
        wrapper: {
          ...formWidths.variants.widths.fitContent,
          minWidth: "0",
          maxWidth: "[100%]",
        },
        frame: {
          width: "[fit-content]",
          minWidth: "0",
          maxWidth: "[100%]",
        },
        readonly: { width: "[fit-content]" },
      },
    },
    contentInset: {
      chips: {
        content: {
          paddingLeft: "[var(--before-input-inset, var(--spacing-1))]",
          paddingRight: "[var(--before-input-inset, var(--spacing-1))]",
          "--content-pad-x": "[var(--before-input-inset, var(--spacing-1))]",
        },
      },
      text: {
        content: {
          paddingLeft: "var(--base-input-padding-x)",
          paddingRight: "var(--base-input-padding-x)",
          "--content-pad-x": "[var(--base-input-padding-x)]",
        },
      },
    },
    loading: {
      true: {
        content: {
          "--clear-edge-offset": "var(--form-inline-gap)",
        },
      },
    },
    align: {
      left: {
        content: {
          "&:focus-within:has(> [data-part='clear']:not([data-hidden]))": {
            "--overflow-row-input-yield": "var(--clear-room)",
            _after: {
              content: '""',
              flex: "[0 0 var(--clear-room)]",
            },
          },
        },
      },
      center: {
        frame: {
          "& input[data-part='input']:first-child": {
            marginRight: "var(--caret-slot)",
          },
        },
        content: clearRoomInOwnWidth,
      },
      right: {
        frame: {
          "& input[data-part='input']:first-child": {
            marginRight: "var(--caret-slot)",
          },
        },
        content: {
          ...clearRoomInOwnWidth,
          _after: { order: "[-1]" },
        },
        clear: {
          right: "[auto]",
          left: "var(--clear-edge-offset)",
          _before: {
            left: "[calc(-1 * var(--clear-edge-offset))]",
            right:
              "[calc(-1 * (var(--form-inline-gap) + var(--clear-backdrop-fade, 16px)))]",
            maskImage:
              "[linear-gradient(to left, transparent, #000 var(--clear-backdrop-fade, 16px))]",
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
        loading: {
          paddingRight: "0",
          paddingLeft: "var(--form-inline-edge)",
        },
      },
    },
    // Room for a neighbouring connected input, as BaseInput's wrapper leaves
    connectsRight: {
      true: {
        wrapper: {
          paddingRight: "[calc(var(--base-input-connector-width) / 2 - 1px)]",
        },
      },
    },
    connectsLeft: {
      true: {
        wrapper: {
          paddingLeft: "[calc(var(--base-input-connector-width) / 2 - 1px)]",
        },
      },
    },
  },
  compoundVariants: [
    {
      variant: "default",
      disabled: true,
      css: {
        frame: {
          "--base-input-border-color": "var(--colors-neutral-s50)",
          "--base-input-background-color": "var(--colors-neutral-s20)",
          color: "neutral.s80",
        },
      },
    },
    {
      variant: "subtle",
      disabled: true,
      css: {
        frame: {
          color: "neutral.s80",
        },
      },
    },
    {
      variant: "default",
      invalid: true,
      css: {
        frame: {
          "&:not(.layer-style_disabled):hover": {
            "--base-input-background-color": "var(--colors-red-s05)",
          },
        },
      },
    },
    {
      variant: "subtle",
      invalid: true,
      css: {
        frame: {
          _before: {
            borderColor: "var(--base-input-border-color)",
          },
        },
      },
    },
    {
      align: "right",
      css: {
        content: {
          paddingRight:
            "[calc(var(--base-input-padding-right) - var(--caret-slot))]",
        },
      },
    },
    {
      align: "center",
      css: {
        content: {
          paddingLeft: "[calc(var(--content-pad-x, 0px) + var(--caret-slot))]",
        },
      },
    },
    // Focused, the clear button's room comes off the left as well, where there is room to spare:
    // the percentage keeps it out of the field's own width, and it gives way before the values do
    {
      align: "center",
      width: ["xs", "sm", "md", "lg", "fullWidth"],
      css: {
        content: {
          "&:focus-within:has(> [data-part='clear']:not([data-hidden]))": {
            _before: {
              content: '""',
              flex: "[0 1000000 calc(var(--clear-room) + 0%)]",
              minWidth: "0",
            },
            "& > div": { flexBasis: "[auto]" },
          },
        },
      },
    },
    {
      variant: "subtle",
      align: "right",
      css: {
        frame: {
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) [data-scope='tags-input'][data-part='root']":
            {
              maskImage:
                "[linear-gradient(to left, black, black calc(100% - var(--clear-mask-span) - var(--clear-backdrop-fade, 13px)), transparent calc(100% - var(--clear-mask-span)))]",
            },
        },
      },
    },
    {
      variant: "subtle",
      size: "xxs",
      css: {
        frame: {
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "xs",
      css: {
        frame: {
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "sm",
      css: {
        frame: {
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "md",
      css: {
        frame: {
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "lg",
      css: {
        frame: {
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.2",
        },
      },
    },
  ],
  defaultVariants: {
    variant: "default",
    size: "md",
    width: "fullWidth",
    contentInset: "chips",
    align: "left",
  },
});
