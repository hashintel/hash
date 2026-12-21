import { sva } from "@hashintel/ds-helpers/css";

/**
 * The models are stacked in a list that scrolls. While the unmapped models are
 * hidden, the first of them shows through as a faded preview at the end of the
 * list, with the button that shows them over the middle of it. Once they are
 * shown, the same button follows the last of them.
 */
export const styles = sva({
  slots: ["root", "list", "footer", "preview", "action"],
  base: {
    root: {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      // Scrolls once the container gives it less height than the list needs.
      maxHeight: "[100%]",
      overflowY: "auto",
    },
    list: {
      display: "flex",
      flexDirection: "column",
      gap: "4",
      flexShrink: "0",
      margin: "0",
      padding: "0",
      listStyle: "none",
    },
    footer: {
      position: "relative",
      flexShrink: "0",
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
