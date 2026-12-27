import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["row"],
  base: {
    row: {
      display: "flex",
      width: "[100%]",
      rowGap: "8",
      // errors render as the row's next sibling, spaced like the first field's own errors
      "&:has(+ *)": { marginBottom: "2" },
      '&:has(+ *):has(> [data-size="xxs"]:first-child)': {
        marginBottom: "1.5",
      },
      '&:has(+ *):has(> [data-size="lg"]:first-child)': {
        marginBottom: "2.5",
      },
      '&:has(+ *):has(> [data-layout="inline"]:first-child)': {
        marginBottom: "1.5",
      },
      '&:has(+ *):has(> [data-layout="inline"][data-size="lg"]:first-child)': {
        marginBottom: "2",
      },

      "& > *": {
        flex: "[1 1 auto]",
        margin: "[0 !important]",
      },
    },
  },
  variants: {
    noWrap: {
      false: {
        row: {
          flexWrap: "wrap",
        },
      },
    },
    gap: {
      md: { row: { columnGap: "3.5" } },
      lg: { row: { columnGap: "7" } },
      xl: { row: { gap: "12" } },
      spaceBetween: {
        row: {
          gap: "12",
          justifyContent: "space-between",

          "& > *": {
            flexGrow: "0",
          },
        },
      },
      none: {
        row: { gap: "0" },
      },
    },
    align: {
      bottom: { row: { alignItems: "flex-end" } },
      center: { row: { alignItems: "center" } },
      top: { row: { alignItems: "flex-start" } },
    },
  },
});
