import { cva } from "@hashintel/ds-helpers/css";

// Hover shade lightness: shifts by 0.06 on white, rising to 0.1 at l <= 0.8.
const shadedLightness =
  "calc(l - min(0.1, 0.06 + (1 - l) * (1 - l)) * sign(l - 0.5))";

export const directionSuffix = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    verticalAlign: "top",
    fontSize: "[calc(1em / 0.85)]",
    width: "[1lh]",
    height: "[1lh]",
    visibility: "hidden",
    "[data-highlighted] &, [data-selected] &": {
      visibility: "visible",
    },
  },
});

export const directionToggle = cva({
  base: {
    appearance: "none",
    border: "none",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "[100%]",
    height: "[100%]",
    background: "[transparent]",
    color: "neutral.s80",
    cursor: "pointer",
    outline: "none",
    borderRadius: "sm",
    padding: "0",
    transition: "[background 0.1s ease, color 0.1s ease]",
    "&:hover": {
      background: `[oklch(from var(--item-bg, {colors.white}) ${shadedLightness} c h)]`,
      color: "neutral.s90",
    },
    "&:focus": {
      background: `[oklch(from var(--item-bg, {colors.white}) ${shadedLightness} c h)]`,
      color: "neutral.s90",
    },
  },
});

export const placeholderLabel = cva({
  base: {
    color: "neutral.s80",
  },
});

export const menuContent = cva({
  base: {
    // && outranks the menu recipe's default max-width variable, which ties on
    // specificity and would otherwise win or lose by extraction order.
    "&&": {
      "--selectable-list-default-max-width": "300px",
    },
  },
});

// The truncation styles must land on the trigger's label span, whose position
// among the Button's element children depends on which side the sort icon
// occupies: icon-left leaves the label last, icon-right leaves it first.
export const triggerButton = cva({
  base: {
    maxWidth: "[100%]",
    "& svg": {
      flexShrink: "0",
    },
  },
  variants: {
    align: {
      left: {
        "& > span:last-child": {
          minWidth: "0",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        },
      },
      right: {
        "& > span:first-child": {
          minWidth: "0",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        },
      },
    },
  },
  defaultVariants: {
    align: "left",
  },
});

// The flippable direction icon is passed as a Button prefix, so it misses the
// Button recipe's icon-slot sizing; mirror its lg 20px override (&& outranks
// the Icon recipe's own --icon-size class, which ties on specificity).
export const triggerIcon = cva({
  variants: {
    size: {
      xxs: {},
      xs: {},
      sm: {},
      md: {},
      lg: { "&&": { "--icon-size": "20px" } },
    },
  },
});

export const triggerDirectionToggle = cva({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    borderRadius: "sm",
    padding: "[3px]",
    margin: "[-3px]",
    transition: "[background 0.1s ease]",
    "&:hover": {
      background: `[oklch(from var(--button-bg, {colors.white}) ${shadedLightness} c h)]`,
    },
  },
  variants: {
    size: {
      xxs: { padding: "[1px]", margin: "[-1px]" },
      xs: {
        padding: "[2px]",
        margin: "[-2px]",
        marginLeft: "[-1px]",
        marginRight: "[-1px]",
      },
      sm: { padding: "[2px]", margin: "[-2px]" },
      md: {},
      lg: {},
    },
    align: {
      left: {},
      right: {},
    },
  },
  compoundVariants: [
    { size: "xxs", align: "left", css: { marginRight: "0" } },
    { size: "xxs", align: "right", css: { marginLeft: "0" } },
    {
      size: "sm",
      align: "left",
      css: { marginLeft: "[-1px]", marginRight: "[-2px]" },
    },
    {
      size: "sm",
      align: "right",
      css: { marginLeft: "[-2px]", marginRight: "[-1px]" },
    },
    {
      size: "md",
      align: "left",
      css: { marginLeft: "[-2px]", marginRight: "[-5px]" },
    },
    {
      size: "md",
      align: "right",
      css: { marginLeft: "[-5px]", marginRight: "[-2px]" },
    },
    {
      size: "lg",
      align: "left",
      css: { marginLeft: "[2px]", marginRight: "[-4px]" },
    },
    {
      size: "lg",
      align: "right",
      css: { marginRight: "[2px]", marginLeft: "[-4px]" },
    },
  ],
  defaultVariants: {
    align: "left",
  },
});
