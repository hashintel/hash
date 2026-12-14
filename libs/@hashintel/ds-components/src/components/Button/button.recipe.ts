import { sva } from "@hashintel/ds-helpers/css";

import { formInlineElements, formSizes } from "../../util/form-size.recipe";

export const styles = sva({
  slots: [
    "button",
    "loadingContainer",
    "loadingSpinner",
    "loadingContent",
    "iconText",
  ],
  base: {
    button: {
      cursor: "pointer",
      display: "inline-block",
      fontWeight: "medium",
      borderWidth: "var(--form-border-width)",
      borderStyle: "solid",
      borderColor: "[var(--button-border-color)]",
      background: "[var(--button-bg)]",
      "& > svg": { "--icon-size": "var(--form-inline-size)" },
      "--button-bg": "{colors.white}",
      textAlign: "center",
      transition:
        "[background 0.15s ease, color 0.15s ease, border 0.15s ease]",
      paddingY: "var(--form-padding-y)",
      minWidth:
        "[calc(round(var(--form-line-height) * var(--leading-factor, 1), 2px) + var(--form-padding-y) * 2 + var(--form-border-width) * 2)]",
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
      },
      '&[aria-disabled="true"]': {
        cursor: "auto",
      },
    },
    loadingContainer: {
      position: "absolute",
      inset: "0",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    },
    loadingSpinner: {
      "&&": { "--loading-spinner-size": "var(--form-inline-size)" },
    },
    loadingContent: {
      visibility: "hidden",
      display: "flex",
      "& > svg": { "--icon-size": "var(--form-inline-size)" },
    },
    iconText: {},
  },
  variants: {
    size: {
      xxs: {
        button: {
          ...formSizes.variants.sizes.xxs,
          ...formInlineElements.variants.sizes.xxs,
          paddingX: "2",
          borderRadius: "md",
          "--button-icon-margin": "var(--spacing-1)",
        },
      },
      xs: {
        button: {
          ...formSizes.variants.sizes.xs,
          ...formInlineElements.variants.sizes.xs,
          paddingX: "2",
          borderRadius: "md",
          "--button-icon-margin": "var(--spacing-1)",
        },
      },
      sm: {
        button: {
          ...formSizes.variants.sizes.sm,
          ...formInlineElements.variants.sizes.sm,
          paddingX: "2",
          borderRadius: "lg",
          "--button-icon-margin": "var(--spacing-1\\.5)",
        },
      },
      md: {
        button: {
          ...formSizes.variants.sizes.md,
          ...formInlineElements.variants.sizes.md,
          paddingX: "3",
          borderRadius: "lg",
          "--button-icon-margin": "var(--spacing-2)",
        },
      },
      lg: {
        button: {
          ...formSizes.variants.sizes.lg,
          ...formInlineElements.variants.sizes.lg,
          paddingX: "4",
          borderRadius: "xl",
          "--button-icon-margin": "var(--spacing-2)",
        },
      },
    },
    shape: {
      default: {},
      round: { button: { borderRadius: "full" } },
    },
    tone: {
      neutral: {
        button: {
          "&:focus-visible": {
            outlineColor:
              "[color-mix(in srgb, {colors.black}, transparent 60%)]",
          },
        },
      },
      brand: {
        button: {
          "&:focus-visible": {
            outlineColor: "blue.a40",
          },
        },
      },
      error: {
        button: {
          "&:focus-visible": {
            outlineColor: "red.a40",
          },
        },
      },
    },
    variant: {
      solid: {},
      subtle: {},
      ghost: {
        button: {
          background: "[transparent]",
          "--button-border-color": "transparent",
        },
      },
      link: {
        button: {
          display: "inline",
          padding: "0 !important",
          border: "0 !important",
          background: "[none !important]",
          textAlign: "[inherit !important]",
          minWidth: "0 !important",
          "&:not([aria-disabled=true]):hover": {
            textDecoration: "underline",
          },
          "&:focus-visible": {
            outlineOffset: "0.5",
          },
        },
      },
      linkSubtle: {
        button: {
          display: "inline",
          padding: "0 !important",
          border: "0 !important",
          background: "[none !important]",
          textAlign: "[inherit !important]",
          minWidth: "0 !important",
          "&:focus-visible": {
            outlineOffset: "0.5",
          },
        },
      },
    },
    isLoading: {
      true: { button: { position: "relative" } },
    },
    hasIcon: {
      true: {
        button: {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        },
      },
    },
    hasIconLeft: {
      true: { iconText: { marginLeft: "var(--button-icon-margin)" } },
    },
    hasIconRight: {
      true: { iconText: { marginRight: "var(--button-icon-margin)" } },
    },
    isDisabled: {
      true: {},
    },
    isPressed: {
      true: {},
    },
    isIconOnly: {
      true: {},
    },
  },
  compoundVariants: [
    // ── Icon-only (square) ──
    {
      size: "xxs",
      isIconOnly: true,
      css: {
        button: { paddingX: "0" },
      },
    },
    {
      size: "xs",
      isIconOnly: true,
      css: {
        button: { paddingX: "0" },
      },
    },
    {
      size: "sm",
      isIconOnly: true,
      css: {
        button: { paddingX: "0.5" },
      },
    },
    {
      size: "md",
      isIconOnly: true,
      css: {
        button: { paddingX: "1" },
      },
    },
    {
      size: "lg",
      isIconOnly: true,
      css: {
        button: { paddingX: "2" },
      },
    },
    // ── Compact sizes: reduce the padding beside an icon/prefix/suffix ──
    {
      size: "xxs",
      hasIconLeft: true,
      isIconOnly: false,
      css: {
        button: { paddingLeft: "1.5" },
      },
    },
    {
      size: "xxs",
      hasIconRight: true,
      isIconOnly: false,
      css: {
        button: { paddingRight: "1.5" },
      },
    },
    {
      size: "xs",
      hasIconLeft: true,
      isIconOnly: false,
      css: {
        button: { paddingLeft: "1.5" },
      },
    },
    {
      size: "xs",
      hasIconRight: true,
      isIconOnly: false,
      css: {
        button: { paddingRight: "1.5" },
      },
    },
    {
      size: "md",
      hasIconLeft: true,
      isIconOnly: false,
      css: {
        button: { paddingLeft: "2.5" },
      },
    },
    {
      size: "md",
      hasIconRight: true,
      isIconOnly: false,
      css: {
        button: { paddingRight: "2.5" },
      },
    },
    {
      size: "lg",
      hasIconLeft: true,
      isIconOnly: false,
      css: {
        button: { paddingLeft: "2.5" },
      },
    },
    {
      size: "lg",
      hasIconRight: true,
      isIconOnly: false,
      css: {
        button: { paddingRight: "2.5" },
      },
    },
    {
      variant: "solid",
      tone: "neutral",
      css: {
        button: {
          "--button-bg": "{colors.neutral.s90}",
          "--button-border-color": "{colors.neutral.s90}",
          color: "fg.onSolid",
          "&:not([aria-disabled=true]):hover": {
            "--button-bg": "{colors.neutral.s80}",
            "--button-border-color": "{colors.neutral.s80}",
          },
        },
      },
    },
    {
      variant: "solid",
      tone: "neutral",
      isPressed: true,
      css: {
        button: {
          "--button-bg": "{colors.neutral.s90}",
          "--button-border-color": "{colors.neutral.s90}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.35)]",
        },
      },
    },
    {
      variant: "solid",
      tone: "neutral",
      isDisabled: true,
      css: {
        button: {
          color: "neutral.s15",
          "--button-bg": "{colors.neutral.s50}",
          "--button-border-color": "{colors.neutral.s50}",
        },
      },
    },

    // ── Solid + Brand (blue) ──
    {
      variant: "solid",
      tone: "brand",
      css: {
        button: {
          "--button-bg": "{colors.blue.s50}",
          "--button-border-color": "{colors.blue.s50}",
          color: "blue.s50.fg",
          "&:not([aria-disabled=true]):hover": {
            "--button-bg": "{colors.blue.s60}",
            "--button-border-color": "{colors.blue.s60}",
          },
        },
      },
    },
    {
      variant: "solid",
      tone: "brand",
      isPressed: true,
      css: {
        button: {
          "--button-bg": "{colors.blue.s70}",
          "--button-border-color": "{colors.blue.s70}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.15)]",
        },
      },
    },
    {
      variant: "solid",
      tone: "brand",
      isDisabled: true,
      css: {
        button: {
          "--button-bg": "{colors.blue.s30}",
          "--button-border-color": "{colors.blue.s30}",
        },
      },
    },

    // ── Solid + Error (red) ──
    {
      variant: "solid",
      tone: "error",
      css: {
        button: {
          "--button-bg": "{colors.red.s50}",
          "--button-border-color": "{colors.red.s50}",
          color: "red.s50.fg",
          "&:not([aria-disabled=true]):hover": {
            "--button-bg": "{colors.red.s60}",
            "--button-border-color": "{colors.red.s60}",
          },
        },
      },
    },
    {
      variant: "solid",
      tone: "error",
      isPressed: true,
      css: {
        button: {
          "--button-bg": "{colors.red.s70}",
          "--button-border-color": "{colors.red.s70}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.15)]",
        },
      },
    },
    {
      variant: "solid",
      tone: "error",
      isDisabled: true,
      css: {
        button: {
          "--button-bg": "{colors.red.s30}",
          "--button-border-color": "{colors.red.s30}",
        },
      },
    },
    // ── Subtle (neutral) ──
    {
      variant: "subtle",
      tone: "neutral",
      css: {
        button: {
          background: "[transparent]",
          "--button-border-color": "{colors.neutral.a40}",
          color: "neutral.s90",
          "&:not([aria-disabled=true]):hover": {
            background: "neutral.a15",
            "--button-bg": "{colors.neutral.s15}",
            "--button-border-color": "{colors.neutral.a50}",
          },
        },
      },
    },
    {
      variant: "subtle",
      tone: "neutral",
      isPressed: true,
      css: {
        button: {
          background: "neutral.a05",
          "--button-bg": "{colors.neutral.s05}",
          color: "neutral.s80",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "subtle",
      tone: "neutral",
      isDisabled: true,
      css: {
        button: {
          background: "neutral.a15",
          "--button-bg": "{colors.neutral.s15}",
          "--button-border-color": "{colors.neutral.a40}",
          color: "neutral.s50",
        },
      },
    },
    // ── Subtle + Brand ──
    {
      variant: "subtle",
      tone: "brand",
      css: {
        button: {
          background: "blue.a20",
          "--button-bg": "{colors.blue.s20}",
          "--button-border-color": "{colors.blue.a30}",
          color: "blue.s20.fg",
          "&:not([aria-disabled=true]):hover": {
            background: "blue.a30",
            "--button-bg": "{colors.blue.s30}",
            "--button-border-color": "{colors.blue.a40}",
          },
        },
      },
    },
    {
      variant: "subtle",
      tone: "brand",
      isPressed: true,
      css: {
        button: {
          color: "blue.s30.fg",
          background: "blue.a30",
          "--button-bg": "{colors.blue.s30}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "subtle",
      tone: "brand",
      isDisabled: true,
      css: {
        button: {
          background: "blue.a20",
          "--button-bg": "{colors.blue.s20}",
          "--button-border-color": "{colors.blue.a30}",
          color: "blue.s40",
        },
      },
    },
    // ── Subtle + Error (red) ──
    {
      variant: "subtle",
      tone: "error",
      css: {
        button: {
          background: "red.a20",
          "--button-bg": "{colors.red.s20}",
          "--button-border-color": "{colors.red.a30}",
          color: "red.s20.fg",
          "&:not([aria-disabled=true]):hover": {
            background: "red.a30",
            "--button-bg": "{colors.red.s30}",
            "--button-border-color": "{colors.red.a40}",
          },
        },
      },
    },
    {
      variant: "subtle",
      tone: "error",
      isPressed: true,
      css: {
        button: {
          color: "red.s30.fg",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "subtle",
      tone: "error",
      isDisabled: true,
      css: {
        button: {
          background: "red.a20",
          "--button-bg": "{colors.red.s20}",
          "--button-border-color": "{colors.red.a30}",
          color: "red.s40",
        },
      },
    },

    // ── Ghost (neutral) ──
    {
      variant: "ghost",
      tone: "neutral",
      css: {
        button: {
          color: "neutral.s90",
          "&:not([aria-disabled=true]):hover": {
            background: "neutral.a15",
            "--button-bg": "{colors.neutral.s15}",
            "--button-border-color": "{colors.neutral.a40}",
          },
        },
      },
    },
    {
      variant: "ghost",
      tone: "neutral",
      isPressed: true,
      css: {
        button: {
          color: "neutral.s80",
          background: "neutral.a10",
          "--button-bg": "{colors.neutral.s10}",
          "--button-border-color": "{colors.neutral.a40}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "ghost",
      tone: "neutral",
      isDisabled: true,
      css: {
        button: {
          color: "neutral.s40",
        },
      },
    },

    // ── Ghost (brand) ──
    {
      variant: "ghost",
      tone: "brand",
      css: {
        button: {
          color: "blue.s60",
          "&:not([aria-disabled=true]):hover": {
            background: "blue.a20",
            "--button-bg": "{colors.blue.s20}",
            "--button-border-color": "{colors.blue.a30}",
          },
        },
      },
    },
    {
      variant: "ghost",
      tone: "brand",
      isPressed: true,
      css: {
        button: {
          color: "blue.s30.fg",
          background: "blue.a30",
          "--button-bg": "{colors.blue.s30}",
          "--button-border-color": "{colors.blue.a40}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "ghost",
      tone: "brand",
      isDisabled: true,
      css: {
        button: {
          color: "blue.s30",
        },
      },
    },
    // ── Ghost (error) ──
    {
      variant: "ghost",
      tone: "error",
      css: {
        button: {
          color: "red.s60",
          "&:not([aria-disabled=true]):hover": {
            background: "red.a20",
            "--button-bg": "{colors.red.s20}",
            "--button-border-color": "{colors.red.a30}",
          },
        },
      },
    },
    {
      variant: "ghost",
      tone: "error",
      isPressed: true,
      css: {
        button: {
          color: "red.s30.fg",
          background: "red.a30",
          "--button-bg": "{colors.red.s30}",
          "--button-border-color": "{colors.red.a40}",
          boxShadow: "[inset 0 2px 4px rgba(0,0,0,0.05)]",
        },
      },
    },
    {
      variant: "ghost",
      tone: "error",
      isDisabled: true,
      css: {
        button: {
          color: "red.s30",
        },
      },
    },

    // ── Link ──
    {
      variant: "link",
      isPressed: true,
      css: {
        button: {
          textDecoration: "underline",
        },
      },
    },
    {
      variant: "link",
      isDisabled: true,
      css: {
        button: {
          opacity: 0.4,
        },
      },
    },
    // ── Link (neutral) ──
    {
      variant: "link",
      tone: "neutral",
      css: {
        button: {
          color: "[inherit]",
        },
      },
    },
    // ── Link (brand) ──
    {
      variant: "link",
      tone: "brand",
      css: {
        button: {
          color: "blue.s60",
        },
      },
    },
    // ── Link (error) ──
    {
      variant: "link",
      tone: "error",
      css: {
        button: {
          color: "red.s50",
        },
      },
    },

    // ── Link Subtle ──
    {
      variant: "linkSubtle",
      isDisabled: true,
      css: {
        button: {
          opacity: 0.4,
        },
      },
    },
    // ── Link Subtle (neutral) ──
    {
      variant: "linkSubtle",
      tone: "neutral",
      css: {
        button: {
          color: "neutral.s90",
          "&:not([aria-disabled=true]):hover": {
            color: "neutral.s70",
          },
        },
      },
    },
    {
      variant: "linkSubtle",
      tone: "neutral",
      isPressed: true,
      css: {
        button: {
          color: "neutral.s80",
        },
      },
    },
    // ── Link (brand) ──
    {
      variant: "linkSubtle",
      tone: "brand",
      css: {
        button: {
          color: "blue.s60",
          "&:not([aria-disabled=true]):hover": {
            color: "blue.s50",
          },
        },
      },
    },
    {
      variant: "linkSubtle",
      tone: "brand",
      isPressed: true,
      css: {
        button: {
          color: "blue.s70",
        },
      },
    },
    // ── Link (error) ──
    {
      variant: "linkSubtle",
      tone: "error",
      css: {
        button: {
          color: "red.s50",
          "&:not([aria-disabled=true]):hover": {
            color: "red.s40",
          },
        },
      },
    },
    {
      variant: "linkSubtle",
      tone: "error",
      isPressed: true,
      css: {
        button: {
          color: "red.s60",
        },
      },
    },
    {
      variant: "link",
      size: "md",
      css: {
        button: {
          fontSize: "[inherit !important]",
          lineHeight: "[inherit !important]",
          letterSpacing: "[inherit !important]",
        },
      },
    },
    {
      variant: "linkSubtle",
      size: "md",
      css: {
        button: {
          fontSize: "[inherit !important]",
          lineHeight: "[inherit !important]",
          letterSpacing: "[inherit !important]",
        },
      },
    },
  ],
  defaultVariants: {
    size: "md",
    tone: "neutral",
    variant: "solid",
  },
});
