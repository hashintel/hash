import { css } from "@hashintel/ds-helpers/css";

export const markdownStyle = css({
  overflowWrap: "anywhere",
  wordBreak: "break-word",
  "& > :first-child": {
    marginTop: "[0]",
  },
  "& > :last-child": {
    marginBottom: "[0]",
  },
  "& p": {
    marginY: "2",
    // Hosts may style bare paragraphs globally (HASH sets their size,
    // leading and colour); model text keeps the panel's own.
    fontSize: "[inherit]",
    lineHeight: "[inherit]",
    color: "[inherit]",
  },
  "& h1, & h2, & h3, & h4, & h5, & h6": {
    marginTop: "3",
    marginBottom: "1",
    fontWeight: "semibold",
    lineHeight: "[1.25]",
    color: "neutral.s110",
  },
  "& h1": {
    fontSize: "[15px]",
  },
  "& h2, & h3": {
    fontSize: "sm",
  },
  "& h4, & h5, & h6": {
    fontSize: "xs",
  },
  "& ul, & ol": {
    marginY: "2",
    paddingLeft: "5",
  },
  "& ul": {
    listStyleType: "disc",
  },
  "& ol": {
    listStyleType: "decimal",
  },
  "& li": {
    marginY: "1",
  },
  "& li > p": {
    marginY: "1",
  },
  "& strong": {
    fontWeight: "semibold",
  },
  "& em": {
    fontStyle: "italic",
  },
  "& ul.contains-task-list": {
    listStyleType: "none",
  },
  "& a": {
    color: "blue.s90",
    textDecorationLine: "underline",
    textUnderlineOffset: "[2px]",
  },
  "& blockquote": {
    marginY: "2",
    marginX: "[0]",
    borderLeftWidth: "[3px]",
    borderLeftStyle: "solid",
    borderLeftColor: "neutral.a40",
    paddingLeft: "3",
    color: "neutral.s90",
  },
  // Code blocks stay light in the host's dark mode, as the highlighter's
  // colours are a light theme's: the design system's light values
  // (`neutral.a30`, `neutral.s20`, and `fg.body` below), not its tokens,
  // which follow the host.
  "& pre": {
    marginY: "2",
    overflowX: "auto",
    borderWidth: "thin",
    borderStyle: "solid",
    borderColor: "[#0000000f]",
    borderRadius: "md",
    backgroundColor: "[#f9f9f9]",
    padding: "2",
  },
  "& :not(pre) > code": {
    fontFamily: "mono",
    fontSize: "xs",
    backgroundColor: "neutral.s20",
    borderWidth: "thin",
    borderStyle: "solid",
    borderColor: "neutral.a30",
    borderRadius: "sm",
    paddingX: "1",
    paddingY: "[2px]",
    // HASH's mono font draws `=>` as an arrow otherwise.
    fontVariantLigatures: "none",
  },
  "& pre code": {
    display: "block",
    minWidth: "[max-content]",
    backgroundColor: "[transparent]",
    padding: "[0]",
    fontFamily: "mono",
    fontSize: "xs",
    lineHeight: "[1.5]",
    // Code that isn't highlighted (still loading, or a language the
    // highlighter doesn't load) reads as light body text.
    color: "[#404040]",
    fontVariantLigatures: "none",
  },
  "& table": {
    width: "[100%]",
    borderCollapse: "collapse",
    fontSize: "[inherit]",
    lineHeight: "[1.4]",
  },
  "& th, & td": {
    paddingX: "2",
    paddingY: "1.5",
    borderBottomWidth: "thin",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.a30",
    textAlign: "left",
    verticalAlign: "top",
    // Cells break between words only: breaking anywhere lets the table
    // squeeze a column down to a letter or two.
    overflowWrap: "normal",
    wordBreak: "normal",
  },
  "& th": {
    fontWeight: "semibold",
    color: "neutral.s110",
    backgroundColor: "neutral.s20",
  },
  "& tbody tr:last-child > td": {
    borderBottomWidth: "[0]",
  },
  "& section[data-footnotes]": {
    marginTop: "3",
    borderTopWidth: "thin",
    borderTopStyle: "solid",
    borderTopColor: "neutral.a30",
    paddingTop: "1",
    fontSize: "xs",
    color: "neutral.s90",
  },
  "& section[data-footnotes] ol": {
    marginY: "1",
  },
  "& hr": {
    marginY: "3",
    borderWidth: "[0]",
    borderTopWidth: "thin",
    borderTopStyle: "solid",
    borderTopColor: "neutral.a30",
  },
});

/** A reply before the Markdown renderer has loaded, or if it failed to. */
export const markdownPlainTextStyle = css({
  whiteSpace: "pre-wrap",
});

/** Streamdown's own root: its first and last blocks sit flush. */
export const markdownRootStyle = css({
  "& > :first-child": {
    marginTop: "[0]",
  },
  "& > :last-child": {
    marginBottom: "[0]",
  },
});

/**
 * Around a table: when its columns can't fit the panel even with every
 * cell wrapped between words, the table scrolls sideways here and the panel
 * never does.
 */
export const markdownTableWrapperStyle = css({
  marginY: "2",
  maxWidth: "[100%]",
  overflowX: "auto",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.a30",
  borderRadius: "md",
});

/**
 * Hidden from sight but read by screen readers, like the "Footnotes" label
 * GFM puts above a reply's footnotes.
 */
export const markdownVisuallyHiddenStyle = css({
  srOnly: true,
});

/**
 * A highlighted token: its colour comes from the light theme as
 * `--hls-light`, in the host's dark mode too, since the code block stays
 * light.
 */
export const markdownCodeTokenStyle = css({
  color: "[var(--hls-light)]",
});

/**
 * A diagram's frame, drawn like a code block. The SVG scales down to the
 * frame's width (Pele sets its `max-width`), and anything wider scrolls
 * inside the frame, so the panel never does. Like a code block, it stays
 * light in the host's dark mode: its colours and Pele's are the design
 * system's light values (`neutral.s00`, `s115`, `s100`, `s110`, `s20`,
 * `s35`, `s80` and `blue.s90`), not its tokens, which follow the host.
 */
export const markdownDiagramStyle = css({
  marginY: "2",
  maxWidth: "[100%]",
  overflowX: "auto",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "[#0000000f]",
  borderRadius: "md",
  backgroundColor: "[#ffffff]",
  padding: "2",
  "--pele-bg": "[#ffffff]",
  "--pele-fg": "[#404040]",
  "--pele-muted": "[#838383]",
  "--pele-line": "[#646464]",
  "--pele-surface": "[#f9f9f9]",
  "--pele-surface-alt": "[#ececec]",
  "--pele-border": "[#bbbbbb]",
  "--pele-accent": "[#0090ff]",
  "& > svg": {
    display: "block",
    marginX: "auto",
  },
  "&[data-diagram='stale']": {
    opacity: "[0.6]",
  },
});

/** Before a streaming diagram first draws, in the frame's light grey. */
export const markdownDiagramPlaceholderStyle = css({
  fontSize: "xs",
  color: "[#8d8d8d]",
});

/** Pele's message under a diagram that failed once the reply settled. */
export const markdownDiagramErrorStyle = css({
  marginY: "1",
  fontFamily: "mono",
  fontSize: "xs",
  whiteSpace: "pre-wrap",
  color: "red.s90",
});
