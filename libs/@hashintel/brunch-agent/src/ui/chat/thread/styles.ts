import { css, cva } from "@hashintel/ds-helpers/css";

/** The transcript's scrolling column. */
export const viewportStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  flex: "[1]",
  minHeight: "[0]",
  overflowY: "auto",
  padding: "3",
  // With the column's gap before the footer that holds "Scroll to latest",
  // the content still ends 16px above the viewport's bottom edge.
  paddingBottom: "1",
  overscrollBehavior: "contain",
});

export const emptyStyle = css({
  display: "flex",
  flex: "[1]",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "2",
  minHeight: "[240px]",
  color: "neutral.s90",
  textAlign: "center",
  fontSize: "sm",
  fontWeight: "medium",
  lineHeight: "[20px]",
  padding: "[20px]",
});

export const messageStyle = cva({
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "[10px]",
    fontSize: "sm",
    fontWeight: "medium",
    lineHeight: "[1.5]",
    color: "neutral.s100",
    userSelect: "text",
  },
  variants: {
    role: {
      assistant: {
        alignSelf: "stretch",
        gap: "1",
        padding: "[6px 0]",
        // Panda orders longhands after shorthands, so this wins over the
        // padding above.
        paddingY: "1",
        '& > [data-answer="brunch"]:not(:first-child)': { marginTop: "1" },
        "@media (hover: hover) and (pointer: fine)": {
          "&:not([data-latest-answer]):not(:hover):not(:focus-within) > [data-answer-actions]":
            {
              opacity: "0",
              pointerEvents: "none",
            },
        },
      },
      user: {
        alignSelf: "flex-end",
        maxWidth: "[92%]",
        gap: "0.5",
        padding: "[0]",
      },
    },
  },
});

// User input isn't Markdown — rendering it as such would mangle stray
// `*`, `_`, `#`, etc. and collapse the single newlines they typed. Render it
// verbatim with preserved whitespace instead.
export const userTextStyle = css({
  display: "flex",
  alignItems: "flex-start",
  gap: "1.5",
  alignSelf: "flex-end",
  backgroundColor: "neutral.a20",
  borderRadius: "lg",
  padding: "[10px]",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
});

/** A written answer's bubble; host pieces that draw an answer of their own use it too. */
export const answerStyle = css({
  alignSelf: "flex-start",
  maxWidth: "[92%]",
  backgroundColor: "blue.a20",
  borderRadius: "lg",
  padding: "[10px]",
  color: "neutral.s100",
  overflowWrap: "anywhere",
  // Once per bubble, as it appears while its turn runs: a later text part
  // starting to stream must not replay it.
  '&[data-active="true"]': {
    animation: "[petrinautComposerActionSwap 180ms ease-out]",
  },
  "@media (prefers-reduced-motion: reduce)": {
    animation: "[none]",
  },
  "[data-work-status] &": {
    alignSelf: "stretch",
    maxWidth: "full",
    backgroundColor: "neutral.s00",
    border: "[1px solid {colors.neutral.a30}]",
  },
});

export const systemNoteStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  paddingX: "3",
  paddingY: "0.5",
  color: "neutral.fg.body",
  fontSize: "[11px]",
  fontWeight: "medium",
  lineHeight: "[16px]",
});

export const systemNoteIconStyle = css({
  flexShrink: 0,
  color: "neutral.s90",
});

export const endingNoteStyle = css({
  alignSelf: "center",
  marginTop: "1.5",
  paddingY: "1",
  fontSize: "xs",
  color: "neutral.s80",
});

export const answerActionsStyle = css({
  display: "flex",
  gap: "1",
  color: "neutral.s80",
});

/**
 * The transcript's last child, with no height: sticky, so its bottom edge
 * stays on the viewport's while the reader is scrolled up, and the way back
 * down can float above it without taking space in the transcript.
 */
export const viewportFooterStyle = css({
  position: "sticky",
  bottom: "0",
  flexShrink: 0,
  height: "[0]",
});

/**
 * Places "Scroll to latest" over the bottom of the visible transcript. It sits
 * outside the button, whose tooltip wraps it in an unpositioned span, and
 * backs the button's translucent fill so it reads over text.
 */
export const scrollToLatestStyle = css({
  position: "absolute",
  bottom: "2",
  left: "[50%]",
  transform: "translateX(-50%)",
  zIndex: "[1]",
  display: "flex",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.a30}]",
  borderRadius: "full",
});
