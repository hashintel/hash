import { sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";

/**
 * A chat window in the frame of a popover: the conversation in its body, and
 * the field for the next message in its footer.
 */
export const styles = sva({
  slots: [
    "window",
    "intro",
    "suggestions",
    "log",
    "message",
    "author",
    "pending",
    "dot",
    "composer",
    "input",
  ],
  base: {
    // One size whatever the conversation holds, so that it stays put as
    // messages arrive. Shorter where there is less room beside the trigger.
    window: {
      width: "[380px]",
      maxWidth: "[calc(100vw - 32px)]",
      height: "[min(520px, var(--available-height, 520px))]",
    },
    intro: {
      margin: "0",
      textStyle: "sm",
      color: "fg.muted",
    },
    suggestions: {
      display: "flex",
      flexDirection: "column",
      alignItems: "flex-start",
      gap: "1.5",
      margin: "0",
      marginTop: "3",
      padding: "0",
      listStyle: "none",
    },
    log: {
      display: "flex",
      flexDirection: "column",
      gap: "3",
      margin: "0",
      padding: "0",
      listStyle: "none",
    },
    // The assistant's messages are plain text from the start edge. The user's
    // are in a box at the end edge.
    message: {
      alignSelf: "flex-start",
      maxWidth: "[100%]",
      textStyle: "sm",
      color: "fg.body",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      "&[data-role=user]": {
        alignSelf: "flex-end",
        maxWidth: "[85%]",
        paddingX: "2.5",
        paddingY: "1.5",
        borderRadius: "xl",
        backgroundColor: "bg.subtle",
      },
    },
    // Says who wrote a message, for screen readers.
    author: srOnly,
    // Three dots where the reply will be, as tall as a line of it.
    pending: {
      display: "flex",
      alignItems: "center",
      gap: "1",
      height: "[1lh]",
      textStyle: "sm",
    },
    dot: {
      width: "[4px]",
      height: "[4px]",
      borderRadius: "full",
      backgroundColor: "neutral.s85",
      animation: "pulse 1.2s ease-in-out infinite",
      "&:nth-child(3)": { animationDelay: "[0.2s]" },
      "&:nth-child(4)": { animationDelay: "[0.4s]" },
      _motionReduce: { animation: "none" },
    },
    composer: {
      display: "flex",
      alignItems: "flex-end",
      gap: "2",
      flexGrow: "1",
      minWidth: "0",
    },
    // The field grows with what is typed, up to about five lines.
    input: {
      flexGrow: "1",
      minWidth: "0",
      "& textarea": { maxHeight: "[112px]" },
    },
  },
});
