import { css, cva } from "@hashintel/ds-helpers/css";

export const suffixDefaultContent = css({
  "[data-part='item']:hover &": {
    display: "none",
  },
});

export const onlyButton = cva({
  base: {
    display: "none",
    cursor: "pointer",
    fontWeight: "[500]",
    _hover: {
      textDecoration: "underline",
    },
    "[data-part='item']:hover &": {
      display: "inline-flex",
    },
  },
  variants: {
    tone: {
      neutral: {
        color: "neutral.s80",
        _hover: { color: "black" },
      },
      brand: {
        color: "blue.s50",
        _hover: { color: "blue.s60" },
      },
    },
  },
  defaultVariants: { tone: "neutral" },
});
