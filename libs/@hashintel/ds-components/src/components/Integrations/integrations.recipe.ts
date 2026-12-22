import { sva } from "@hashintel/ds-helpers/css";

/**
 * Two columns that scroll separately, each as wide as its content: the source
 * models on the left, and on the right a short box for each result they feed. Lines drawn over the gap
 * between the columns join each model to its results.
 *
 * While the unmapped models are hidden, the first of them shows through as a
 * faded preview at the end of the models, with the button that shows them over
 * the middle of it. Once they are shown, the same button follows the last of
 * them.
 */
export const styles = sva({
  slots: [
    "root",
    "sources",
    "list",
    "footer",
    "preview",
    "action",
    "results",
    "resultList",
    "result",
    "resultRow",
    "resultHeading",
    "resultKind",
    "resultTitle",
    "resultCount",
    "resultError",
  ],
  base: {
    // As tall as a container that sets a height, so that each column scrolls
    // within it. Holds the lines, which are placed against it, and are drawn
    // in the gap between the columns.
    //
    // Each column is as wide as the widest thing in it, up to a limit, so
    // that its boxes are all one width and wrap as little as they can. When
    // the two do not fit, the models take 70% of the width and the results
    // 30%, and either takes what the other does not need.
    root: {
      position: "relative",
      display: "flex",
      columnGap: "[96px]",
      height: "[100%]",
    },
    sources: {
      flexGrow: "1",
      flexShrink: "1",
      flexBasis: "[70%]",
      maxWidth: "[max-content]",
      minWidth: "0",
      display: "flex",
      flexDirection: "column",
      gap: "4",
      minHeight: "0",
      overflowY: "auto",
      scrollbarWidth: "[thin]",
    },
    // A model is at most 550px wide, which caps the width of its column.
    list: {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      flexShrink: "0",
      maxWidth: "[550px]",
      margin: "0",
      padding: "0",
      listStyle: "none",
    },
    footer: {
      position: "relative",
      flexShrink: "0",
      maxWidth: "[550px]",
    },
    // Drawn as a skeleton: the text of the model in a light grey and its
    // borders in a lighter one, on a very light grey that is rounded as the
    // model is. Fades to nothing over its last 42px.
    preview: {
      maxHeight: "[120px]",
      overflow: "hidden",
      borderTopRadius: "xl",
      backgroundColor: "neutral.s20",
      maskImage:
        "[linear-gradient(to top, transparent, rgba(0, 0, 0, 0.6) 72px)]",
      "& *": {
        color: "neutral.a75!",
        borderColor: "neutral.a60!",
        backgroundColor: "[transparent !important]",
      },
    },
    // The space beneath keeps the focus ring inside the scrolling list.
    action: {
      display: "flex",
      justifyContent: "center",
      paddingBottom: "1",
    },
    results: {
      flexGrow: "1",
      flexShrink: "1",
      flexBasis: "[30%]",
      maxWidth: "[max-content]",
      minWidth: "0",
      display: "flex",
      flexDirection: "column",
      minHeight: "0",
      overflowY: "auto",
      scrollbarWidth: "[thin]",
    },
    // In the middle of its column while it fits, and from the top once the
    // column has to scroll.
    resultList: {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      flexShrink: "0",
      marginY: "auto",
      padding: "0",
      listStyle: "none",
    },
    // The title bar of a model, on its own. It is a button. With a fault it
    // is red, as the title bar of a model is, and lists its errors beneath.
    result: {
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
      // A little darker when one of its lines is picked out.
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
    // As tall as the title of a model, so that a line meets both alike.
    resultRow: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "2",
      minHeight: "[24px]",
    },
    // The name of the type. A link type says so after it, in small text.
    resultHeading: {
      display: "flex",
      alignItems: "baseline",
      gap: "1.5",
      minWidth: "0",
      textAlign: "start",
    },
    resultKind: {
      textStyle: "xs",
      color: "fg.muted",
    },
    resultTitle: {
      textStyle: "sm",
      fontWeight: "semibold",
      color: "fg.heading",
    },
    resultError: {
      marginBottom: "0.5",
      textAlign: "start",
      textStyle: "xs",
      color: "red.fg.body",
    },
    // As the count in the bar at the bottom of a model.
    resultCount: {
      flexShrink: "0",
      textStyle: "xs",
      color: "neutral.s90",
      whiteSpace: "nowrap",
    },
  },
  variants: {
    collapsed: {
      true: {
        // Centres the button over the preview.
        action: {
          position: "absolute",
          inset: "0",
          alignItems: "center",
          paddingBottom: "0",
        },
      },
    },
  },
});
