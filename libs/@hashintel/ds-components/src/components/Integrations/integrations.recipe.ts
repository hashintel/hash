import { sva } from "@hashintel/ds-helpers/css";

/**
 * Two columns that scroll separately, each as wide as its content: the source
 * models on the left and the results they feed on the right. One side is laid
 * out in full, as a table for each box, and the other as a short box for each.
 * Lines drawn over the gap between the columns join each model to its results.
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
    "summaryList",
  ],
  base: {
    // As tall as a container that sets a height, so that each column scrolls
    // within it. Holds the lines, which are placed against it, and are drawn
    // in the gap between the columns.
    //
    // Each column is as wide as the widest thing in it, up to a limit, so
    // that its boxes are all one width and wrap as little as they can. When
    // the two do not fit, they share the width as the view says, and either
    // takes what the other does not need.
    root: {
      position: "relative",
      display: "flex",
      columnGap: "[96px]",
      height: "[100%]",
    },
    sources: {
      flexGrow: "1",
      flexShrink: "1",
      maxWidth: "[max-content]",
      minWidth: "0",
      display: "flex",
      flexDirection: "column",
      gap: "4",
      minHeight: "0",
      overflowY: "auto",
      scrollbarWidth: "[thin]",
    },
    // A table is at most 550px wide, which caps the width of its column.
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
      maxWidth: "[max-content]",
      minWidth: "0",
      display: "flex",
      flexDirection: "column",
      gap: "4",
      minHeight: "0",
      overflowY: "auto",
      scrollbarWidth: "[thin]",
    },
    // The short boxes: in the middle of their column while they fit, and from
    // the top once the column has to scroll.
    summaryList: {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      flexShrink: "0",
      marginY: "auto",
      padding: "0",
      listStyle: "none",
    },
  },
  variants: {
    // The side laid out in full has 70% of the width to shrink into, and the
    // short boxes 30%.
    view: {
      source: {
        sources: { flexBasis: "[70%]" },
        results: { flexBasis: "[30%]" },
      },
      result: {
        sources: { flexBasis: "[30%]" },
        results: { flexBasis: "[70%]" },
      },
    },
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
