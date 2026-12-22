import { sva } from "@hashintel/ds-helpers/css";

/**
 * The title bar of an integration table, on its own. With a fault it is red,
 * as the title bar of a table is, and lists its errors beneath its title.
 */
export const styles = sva({
  slots: ["root", "row", "heading", "title", "label", "count", "error"],
  base: {
    // A button, with little of a button's look.
    root: {
      appearance: "none",
      width: "[100%]",
      maxWidth: "[350px]",
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[-2px]",
      },
      display: "flex",
      flexDirection: "column",
      paddingX: "3",
      paddingY: "2",
      borderWidth: "[1px]",
      borderStyle: "solid",
      borderColor: "bd.subtle",
      borderRadius: "xl",
      backgroundColor: "bg.subtle",
      fontFamily: "body",
      transition: "[border-color 0.15s ease, background-color 0.15s ease]",
      // A little darker when picked out.
      "&[data-highlighted]": {
        borderColor: "bd.solid",
        backgroundColor: "bg.subtle.hover",
      },
      "&[data-invalid]": {
        borderColor: "red.bd.solid",
        backgroundColor: "red.bg.subtle",
      },
      "&[data-invalid][data-highlighted]": {
        borderColor: "red.bd.strong",
        backgroundColor: "red.bg.subtle.hover",
      },
    },
    // As tall as the title of a table, so that a line meets both alike.
    row: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "2",
      minHeight: "[24px]",
    },
    // The title, with its label after it in small text.
    heading: {
      display: "flex",
      alignItems: "baseline",
      gap: "1.5",
      minWidth: "0",
      textAlign: "start",
    },
    title: {
      textStyle: "sm",
      fontWeight: "semibold",
      color: "fg.heading",
    },
    label: {
      textStyle: "xs",
      color: "fg.muted",
    },
    // As the count in the bar at the bottom of a table.
    count: {
      flexShrink: "0",
      textStyle: "xs",
      color: "neutral.s90",
      whiteSpace: "nowrap",
    },
    error: {
      marginBottom: "0.5",
      textAlign: "start",
      textStyle: "xs",
      color: "red.fg.body",
    },
  },
});
