import { sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";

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
    "layout",
    "titleBar",
    "sourceSide",
    "resultSide",
    "barStart",
    "barEnd",
    "title",
    "viewToggle",
    "viewIcon",
    "viewIconLarge",
    "viewIconSmall",
    "viewIconLine",
    "viewIconLabel",
    "columns",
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
    root: {
      position: "relative",
      display: "flex",
      height: "[100%]",
    },
    // The bar and the columns beneath it, no wider than the columns need.
    layout: {
      display: "flex",
      flexDirection: "column",
      gap: "6",
      flexShrink: "1",
      minWidth: "0",
      maxWidth: "[100%]",
      height: "[100%]",
    },
    // A box across both columns: the switch between views in the middle, and
    // a half either side of it. The halves are equal, which keeps the switch
    // in the middle.
    titleBar: {
      display: "grid",
      gridTemplateColumns: "[1fr auto 1fr]",
      alignItems: "center",
      columnGap: "3",
      flexShrink: "0",
      // The border counts towards the height.
      boxSizing: "border-box",
      height: "[44px]",
      paddingX: "2",
      borderWidth: "[1px]",
      borderStyle: "solid",
      borderColor: "neutral.s35",
      borderRadius: "xl",
      backgroundColor: "neutral.a20",
    },
    title: {
      gridColumn: "[2]",
      minWidth: "0",
      margin: "0",
      fontFamily: "body",
      textStyle: "base",
      fontWeight: "semibold",
      color: "fg.heading",
      whiteSpace: "nowrap",
    },
    // A half of the bar, on one side of the switch. Its title is in the middle
    // of it: the columns either side of the title are equal, one of them
    // holding what is at that end of the bar.
    sourceSide: {
      gridColumn: "[1]",
      display: "grid",
      gridTemplateColumns: "[1fr auto 1fr]",
      alignItems: "center",
      columnGap: "2",
      minWidth: "0",
    },
    // The other half.
    resultSide: {
      gridColumn: "[3]",
      display: "grid",
      gridTemplateColumns: "[1fr auto 1fr]",
      alignItems: "center",
      columnGap: "2",
      minWidth: "0",
    },
    barStart: {
      gridColumn: "[1]",
      justifySelf: "start",
      display: "flex",
      alignItems: "center",
      gap: "1",
    },
    barEnd: {
      gridColumn: "[3]",
      justifySelf: "end",
      display: "flex",
      alignItems: "center",
      gap: "1",
    },
    // Its segments hold a picture each, so they have less side padding than
    // suits a word, which brings them nearer to square.
    viewToggle: {
      gridColumn: "[2]",
      display: "flex",
      "& [data-part=item]": { "--sc-item-px": "4px" },
    },
    // A picture of a view, drawn from boxes: one for each column, either side
    // of a line for the gap. All three pictures are one width.
    viewIcon: {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "[2px]",
      width: "[20px]",
      height: "[12px]",
    },
    // A column that lists its fields.
    viewIconLarge: {
      width: "[7px]",
      height: "[12px]",
      borderWidth: "[1.5px]",
      borderStyle: "solid",
      borderColor: "[currentColor]",
      borderRadius: "xs",
    },
    // A column of short boxes.
    viewIconSmall: {
      width: "[5px]",
      height: "[7px]",
      borderWidth: "[1.5px]",
      borderStyle: "solid",
      borderColor: "[currentColor]",
      borderRadius: "xs",
    },
    viewIconLine: {
      width: "[1px]",
      height: "[12px]",
      backgroundColor: "[currentColor]",
    },
    // Names the view, for screen readers.
    viewIconLabel: srOnly,
    // Each column is as wide as the widest thing in it, up to a limit, so
    // that its boxes are all one width and wrap as little as they can. When
    // the two do not fit, they share the width as the view says, and either
    // takes what the other does not need.
    columns: {
      display: "flex",
      columnGap: "[96px]",
      flexGrow: "1",
      minHeight: "0",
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
    // Keeps the lines clear of the bar: its 44px and the 24px gap beneath it.
    // The bar and columns are centred, so that the switch in the middle of
    // the bar stays where it is as the view changes the width of the columns.
    withHeader: {
      true: {
        root: {
          "--integration-connectors-top": "68px",
          justifyContent: "center",
        },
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
