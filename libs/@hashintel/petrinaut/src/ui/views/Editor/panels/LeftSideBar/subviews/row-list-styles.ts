import { css, cva } from "@hashintel/ds-helpers/css";

// The rows of the sidebar's lists: the Nets list and the Visualizers list.

export const listStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[1px]",
  mx: "-1",
});

export const itemStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    minHeight: "8",
    p: "1",
    borderRadius: "lg",
    textStyle: "sm",
    fontWeight: "medium",
    color: "neutral.s115",
    cursor: "pointer",
    transition: "[background-color 100ms ease-out]",
    _hover: {
      backgroundColor: "neutral.bg.surface.hover",
      "& [data-row-action]": { display: "flex" },
    },
    _focus: {
      outline: "none",
      backgroundColor: "neutral.bg.surface.hover",
    },
    /* The row's buttons show on hover or while the row or a button holds
       focus. Hidden with `display` so they take no width until shown. */
    "& [data-row-action]": {
      display: "none",
    },
    "&:focus-within [data-row-action]": {
      display: "flex",
    },
    /* The options popover hangs off the gear: the gear has to stay laid out
       while it is open, or the popover loses its anchor. */
    "&[data-options-open] [data-row-action]": {
      display: "flex",
    },
  },
  variants: {
    active: {
      true: {
        backgroundColor: "blue.s30",
        fontWeight: "semibold",
        _hover: {
          backgroundColor: "blue.s40",
        },
        _focus: {
          backgroundColor: "blue.s40",
        },
      },
    },
  },
});

export const iconStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "neutral.s70",
});

export const nameStyle = css({
  flex: "1",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minWidth: "0",
});

/* A row with a title is two lines: the title, then the name in the type of
   code. Each line truncates on its own. */
export const titleLineStyle = css({
  display: "block",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const codeNameStyle = css({
  display: "block",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  textStyle: "xs",
  fontWeight: "normal",
  color: "neutral.s85",
  fontFamily: "mono",
});
