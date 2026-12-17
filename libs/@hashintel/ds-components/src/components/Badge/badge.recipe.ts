import { cva } from "@hashintel/ds-helpers/css";

// The badge pill itself (e.g. "99+"): a small tinted status chip. `BaseBadge`
// owns where it sits; this recipe owns how it looks. With no `content` it
// collapses to a small dot.
export const badgeRecipe = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5",
    boxSizing: "border-box",
    flexShrink: "0",
    minWidth: "[var(--badge-size)]",
    height: "[var(--badge-size)]",
    paddingInline: "var(--spacing-1)",
    fontFamily: "body",
    textStyle: "xxs",
    fontSize: "[10px]",
    fontWeight: "semibold",
    lineHeight: "[1]",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    userSelect: "none",
    background: "[var(--badge-bg)]",
    border: "[1px solid var(--badge-bd)]",
    borderRadius: "[var(--badge-radius)]",
    "--badge-size": "[16px]",
    "--badge-radius": "var(--radii-sm)",
  },
  variants: {
    color: {
      grey: {
        "--badge-bg": "var(--colors-neutral-s30)",
        "--badge-bd": "var(--colors-neutral-s40)",
        color: "neutral.s90",
      },
      red: {
        "--badge-bg": "var(--colors-red-s20)",
        "--badge-bd": "var(--colors-red-s30)",
        color: "red.s20.fg",
      },
      blue: {
        "--badge-bg": "var(--colors-blue-s20)",
        "--badge-bd": "var(--colors-blue-s30)",
        color: "blue.s20.fg",
      },
      green: {
        "--badge-bg": "var(--colors-green-s20)",
        "--badge-bd": "var(--colors-green-s30)",
        color: "green.s20.fg",
      },
      orange: {
        "--badge-bg": "var(--colors-orange-s20)",
        "--badge-bd": "var(--colors-orange-s30)",
        color: "orange.s20.fg",
      },
      yellow: {
        "--badge-bg": "var(--colors-yellow-s20)",
        "--badge-bd": "var(--colors-yellow-s30)",
        color: "yellow.s20.fg",
      },
      purple: {
        "--badge-bg": "var(--colors-purple-s20)",
        "--badge-bd": "var(--colors-purple-s30)",
        color: "purple.s20.fg",
      },
      pink: {
        "--badge-bg": "var(--colors-pink-s20)",
        "--badge-bd": "var(--colors-pink-s30)",
        color: "pink.s20.fg",
      },
    },
    shape: {
      square: {},
      round: { "--badge-radius": "var(--radii-full)" },
    },
    dot: {
      true: {
        "--badge-size": "[8px]",
        "--badge-radius": "var(--radii-full)",
        "--badge-bd": "[transparent]",
        background: "[currentColor]",
        paddingInline: "0",
      },
    },
  },
  defaultVariants: {
    color: "grey",
    shape: "round",
  },
});
