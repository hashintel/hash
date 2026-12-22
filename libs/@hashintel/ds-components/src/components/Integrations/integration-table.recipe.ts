import { sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";

/**
 * The table has three columns: the fields, as wide as the widest of them; a
 * narrow gap for the arrow; and the results, which take what is left. The box
 * is therefore no wider than its content needs when its container lets it
 * choose.
 */
export const styles = sva({
  slots: [
    "root",
    "table",
    "fieldColumn",
    "gapColumn",
    "header",
    "headerContent",
    "iconButton",
    "sortButton",
    "heading",
    "title",
    "titleButton",
    "errors",
    "deleteButton",
    "columnHeaders",
    "cell",
    "gap",
    "arrow",
    "labelRow",
    "label",
    "field",
    "fieldName",
    "fieldType",
    "result",
    "line",
    "text",
    "fieldRef",
    "sizerCell",
    "sizerSpacer",
    "sizer",
    "footer",
    "toggle",
    "toggleIcon",
    "toggleCount",
    "toggleLabel",
  ],
  base: {
    root: {
      // Contains the hidden column headers, which would otherwise be placed
      // against the page and add to its height from inside a scrolling list.
      position: "relative",
      // Field names do not wrap, so a narrow box scrolls rather than cuts off.
      overflowX: "auto",
      overflowY: "hidden",
      borderWidth: "[1px]",
      borderStyle: "solid",
      borderColor: "bd.subtle",
      borderRadius: "xl",
      transition: "[border-color 0.15s ease]",
      backgroundColor: "bg.surface",
      fontFamily: "body",
      color: "fg.body",
    },
    table: {
      width: "[100%]",
      borderCollapse: "collapse",
    },
    // Asks for less than its content needs, so that it shrinks to fit it.
    fieldColumn: {
      width: "[1px]",
    },
    gapColumn: {
      width: "[48px]",
    },
    header: {
      paddingX: "3",
      paddingY: "2",
      textAlign: "start",
      backgroundColor: "bg.subtle",
    },
    // The buttons stay beside the title when errors are listed beneath it.
    headerContent: {
      display: "flex",
      alignItems: "flex-start",
      gap: "0.5",
    },
    // A bare button around an icon: only its color changes.
    iconButton: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
      width: "[24px]",
      height: "[24px]",
      padding: "0",
      appearance: "none",
      borderWidth: "[0px]",
      borderRadius: "sm",
      backgroundColor: "[transparent]",
      cursor: "pointer",
      transition: "[color 0.15s ease]",
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[-2px]",
      },
    },
    // Each button is pulled outwards, so that its icon rather than its edge
    // lines up with the content below.
    //
    // Faint until a sort is applied, which turns it a bright blue. The pointer
    // turns it a darker blue in either case.
    sortButton: {
      marginLeft: "[-6px]",
      color: "fg.subtle",
      "&[aria-pressed=true]": { color: "blue.fg.muted" },
      "&:hover": { color: "blue.s100" },
      "&[aria-pressed=true]:hover": { color: "blue.fg.link" },
    },
    heading: {
      flex: "1",
      minWidth: "0",
    },
    // As tall as the buttons, whether or not there are any.
    title: {
      display: "flex",
      alignItems: "center",
      minHeight: "[24px]",
      textStyle: "sm",
      fontWeight: "semibold",
      color: "fg.heading",
    },
    // The title as a button, with nothing of a button's look. As wide as its
    // text, so that its focus ring is.
    titleButton: {
      width: "[fit-content]",
      padding: "0",
      appearance: "none",
      borderWidth: "[0px]",
      borderRadius: "sm",
      backgroundColor: "[transparent]",
      fontFamily: "body",
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[2px]",
      },
    },
    errors: {
      margin: "0",
      marginBottom: "0.5",
      padding: "0",
      listStyle: "none",
      textStyle: "xs",
      color: "red.fg.body",
    },
    // The color of the title, and red under the pointer.
    deleteButton: {
      marginRight: "[-6px]",
      color: "fg.heading",
      "&:hover": { color: "red.fg.muted" },
    },
    // Kept for screen readers, which announce them with each cell.
    columnHeaders: srOnly,
    // Draws the line above each row. The row of a field with a fault is
    // faintly red.
    cell: {
      paddingX: "3",
      paddingY: "2",
      borderTopWidth: "[1px]",
      borderTopStyle: "solid",
      borderTopColor: "bd.subtle",
      textAlign: "start",
      "tr[data-invalid] > &": { backgroundColor: "red.a20" },
    },
    // Centres its arrow between the fields and the results, and in the height
    // of the row.
    gap: {
      paddingX: "2",
      paddingY: "2",
      borderTopWidth: "[1px]",
      borderTopStyle: "solid",
      borderTopColor: "bd.subtle",
      verticalAlign: "middle",
      "tr[data-invalid] > &": { backgroundColor: "red.a20" },
    },
    // As faint as a border.
    arrow: {
      display: "flex",
      justifyContent: "center",
      color: "bd.strong",
    },
    // A label reads as part of the row beneath it, so no line divides them.
    labelRow: {
      "& + tr > *": { borderTopWidth: "[0px]" },
    },
    label: {
      paddingX: "3",
      paddingTop: "2.5",
      paddingBottom: "0",
      borderTopWidth: "[1px]",
      borderTopStyle: "solid",
      borderTopColor: "bd.subtle",
      textAlign: "start",
      textStyle: "xs",
      fontWeight: "medium",
      color: "fg.heading",
    },
    field: {
      fontWeight: "normal",
      verticalAlign: "top",
    },
    // Neither line wraps, so that the column is as wide as the widest field.
    // Red when the field has a fault.
    fieldName: {
      display: "block",
      fontFamily: "mono",
      textStyle: "xs",
      whiteSpace: "nowrap",
      "tr[data-invalid] &": { color: "red.fg.body" },
    },
    fieldType: {
      display: "block",
      marginTop: "0.5",
      textStyle: "xs",
      color: "fg.muted",
      whiteSpace: "nowrap",
    },
    result: {
      textStyle: "sm",
      verticalAlign: "middle",
    },
    line: {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: "1.5",
      rowGap: "1",
      "& + &": { marginTop: "1.5" },
    },
    text: {
      textStyle: "xs",
      color: "fg.muted",
    },
    fieldRef: {
      fontFamily: "mono",
      textStyle: "xs",
    },
    // Pads the sizer as a field cell is padded, but adds no height.
    sizerCell: {
      paddingX: "3",
      paddingY: "0",
    },
    sizerSpacer: {
      padding: "0",
    },
    sizer: {
      height: "0",
      overflow: "hidden",
      visibility: "hidden",
    },
    // Stays in view when a narrow box scrolls sideways.
    footer: {
      position: "sticky",
      left: "0",
      borderTopWidth: "[1px]",
      borderTopStyle: "solid",
      borderTopColor: "bd.subtle",
    },
    // The middle column holds the chevron, so that it is centred in the bar
    // whatever is beside it.
    //
    // The bar has the background of the header, and its chevron and count are
    // dark enough to read on it.
    toggle: {
      display: "grid",
      gridTemplateColumns: "[1fr auto 1fr]",
      alignItems: "center",
      columnGap: "2",
      width: "[100%]",
      paddingX: "3",
      paddingY: "1.5",
      appearance: "none",
      borderWidth: "[0px]",
      backgroundColor: "bg.subtle",
      fontFamily: "body",
      textStyle: "xs",
      textAlign: "start",
      color: "fg.body",
      cursor: "pointer",
      "&:hover": {
        backgroundColor: "bg.subtle.hover",
        color: "fg.heading",
      },
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[-2px]",
      },
    },
    // The icon set has a regular and a heavy chevron. This is the regular one,
    // enlarged to the size of the heavy one and given a stroke, for a weight
    // between the two.
    toggleIcon: {
      gridColumn: "[2]",
      display: "inline-flex",
      scale: "[1.2]",
      "& svg": {
        stroke: "[currentColor]",
        strokeWidth: "[8px]",
        strokeLinejoin: "round",
      },
    },
    // A step lighter than the chevron, at rest and under the pointer.
    toggleCount: {
      gridColumn: "[3]",
      justifySelf: "end",
      whiteSpace: "nowrap",
      color: "neutral.s90",
      "button:hover > &": { color: "neutral.s100" },
    },
    // Says what the count is about, for screen readers.
    toggleLabel: srOnly,
  },
  variants: {
    // Turns the outer border and the header red. The lines inside the box
    // and the bar at the bottom stay grey.
    invalid: {
      true: {
        root: { borderColor: "red.bd.solid" },
        header: { backgroundColor: "red.bg.subtle" },
      },
    },
    // Darkens the outer border a little.
    highlighted: {
      true: {
        root: { borderColor: "bd.solid" },
      },
    },
  },
  compoundVariants: [
    {
      invalid: true,
      highlighted: true,
      css: { root: { borderColor: "red.bd.strong" } },
    },
  ],
});
