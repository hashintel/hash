/**
 * The look of the expression editor: the field, chips, function nodes,
 * marks, the completion list and the argument hint.
 */
import { EditorView } from "@codemirror/view";

const surface = "var(--colors-neutral-s00, #ffffff)";
export const textColor = "var(--colors-neutral-s120, #202020)";

/**
 * The colours of a chip, as the custom properties its parts read. `solid` is
 * the hue at full strength and `dark` its text tone. The fill and the line
 * are mixed with the surface, so a chip looks the same on a frame of any
 * colour, and the ink is drawn towards the colour of the text.
 */
const chipColors = (color: string, [solid, dark]: [string, string]) => ({
  "--chip-mark": `var(--colors-${color}-s100, ${solid})`,
  "--chip-fill": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 9%, ${surface})`,
  "--chip-line": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 32%, ${surface})`,
  "--chip-ink": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 70%, ${textColor})`,
});

/**
 * The colours of a function node, by the kind of function. The tint and the
 * line let through what is behind them: a node inside another of its kind is
 * a shade deeper.
 */
const nodeColors = (color: string, [solid, dark]: [string, string]) => ({
  "--node-tint": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 8%, transparent)`,
  "--node-line": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 26%, transparent)`,
  "--node-ink": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 60%, ${textColor})`,
});

/** The colours of each kind of function, on what `selector` matches. */
export const nodeGroupColors = (selector: string) => ({
  [`${selector}[data-group="math"]`]: nodeColors("orange", [
    "#ef5f00",
    "#cc4e00",
  ]),
  [`${selector}[data-group="logic"]`]: nodeColors("pink", [
    "#cf3897",
    "#c2298a",
  ]),
  [`${selector}[data-group="tokens"]`]: nodeColors("blue", [
    "#0588f0",
    "#0d74ce",
  ]),
  [`${selector}[data-group="time"]`]: nodeColors("yellow", [
    "#ffdc00",
    "#9e6c00",
  ]),
});

/** The colours of a function of no known kind. */
export const plainNodeColors = {
  "--node-tint": "var(--colors-neutral-a30, rgba(0, 0, 0, 0.06))",
  "--node-line": "var(--colors-neutral-a40, rgba(0, 0, 0, 0.09))",
  "--node-ink": textColor,
};

/** The line under what is in error, on text and on a chip alike. */
const errorLine = {
  textDecoration: "underline wavy var(--colors-red-s90, #dc2626)",
  textDecorationThickness: "1.5px",
  textDecorationSkipInk: "none",
  textUnderlineOffset: "3px",
};

const floatingBox = {
  border: "1px solid var(--colors-neutral-a40)",
  borderRadius: "8px",
  backgroundColor: "var(--colors-neutral-s00)",
  boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12)",
  fontFamily: "var(--fonts-body, inherit)",
  fontSize: "12px",
};

// CodeMirror mounts its styles ahead of the page's, so the field's own box
// is styled through `&.cm-editor`, which outweighs a reset of one class.
export const theme = EditorView.theme({
  "&.cm-editor": {
    fontFamily: "var(--fonts-mono, 'JetBrains Mono Variable', monospace)",
    fontSize: "13px",
    // No ligature: `=>`, `<=` and `<>` are read as the characters they are.
    fontVariantLigatures: "none",
    borderRadius: "8px",
    border: "1px solid var(--colors-neutral-a40)",
    backgroundColor: "var(--colors-neutral-s00)",
    color: "var(--colors-neutral-s120)",
  },
  // The line the inputs of the design system take when focused.
  "&.cm-focused": {
    outline: "1px solid var(--colors-neutral-s80, #bbbbbb)",
    outlineOffset: "-1px",
  },
  // CodeMirror gives its scroller a font of its own: the text takes the
  // font of the field from here.
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "30px" },
  ".cm-content": { padding: "6px 8px", caretColor: "currentColor" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--colors-neutral-s70)" },
  // A chip, and `.count` where it is the second half of one: the two read
  // the same colours.
  ".cm-expression-chip, .cm-expression-property-joined": {
    display: "inline-block",
    // Lower than the lowest frame of a function node, by a pixel on each
    // side, and raised to sit in the middle of it.
    position: "relative",
    top: "-0.5px",
    lineHeight: "18px",
    fontFamily: "var(--fonts-body, inherit)",
    fontSize: "12px",
    fontWeight: "500",
    whiteSpace: "nowrap",
    backgroundColor: "var(--chip-fill)",
    color: "var(--chip-ink)",
    ...chipColors("blue", ["#0588f0", "#0d74ce"]),
  },
  ".cm-expression-chip": {
    padding: "0 7px",
    margin: "0 1px",
    borderRadius: "999px",
    cursor: "default",
    boxShadow: "inset 0 0 0 1px var(--chip-line)",
  },
  // The chip ends square where `.count` follows, and its right edge is the
  // line that splits the pill.
  ".cm-expression-chip[data-joined]": {
    marginRight: "0",
    paddingRight: "6px",
    borderRadius: "999px 0 0 999px",
  },
  ".cm-expression-property.cm-expression-property-joined": {
    // The ink of the chip, a little lighter: the name is what is read first.
    "--half-ink": "color-mix(in oklab, var(--chip-ink) 78%, transparent)",
    color: "var(--half-ink)",
    boxShadow: "inset 0 1px var(--chip-line), inset 0 -1px var(--chip-line)",
  },
  // The dot of `.count`: the glyph keeps its place for the caret, and the
  // round dot of an attribute's chip is drawn over it.
  '.cm-expression-property.cm-expression-property-joined[data-part="dot"]': {
    boxSizing: "content-box",
    width: "3px",
    padding: "0 3.5px 0 5px",
    color: "transparent",
  },
  '.cm-expression-property-joined[data-part="dot"]::after': {
    content: '""',
    position: "absolute",
    left: "6.5px",
    top: "50%",
    width: "3px",
    height: "3px",
    borderRadius: "50%",
    transform: "translate(-50%, -50%)",
    backgroundColor: "var(--half-ink)",
  },
  '.cm-expression-property.cm-expression-property-joined[data-part="name"]': {
    paddingRight: "7px",
    marginRight: "1px",
    borderRadius: "0 999px 999px 0",
    boxShadow:
      "inset 0 1px var(--chip-line), inset 0 -1px var(--chip-line), inset -1px 0 var(--chip-line)",
  },
  ".cm-expression-chip::before": {
    content: '""',
    display: "inline-block",
    width: "6px",
    height: "6px",
    marginRight: "5px",
    borderRadius: "50%",
    backgroundColor: "var(--chip-mark)",
    verticalAlign: "1px",
  },
  '.cm-expression-chip[data-target="parameter"]': chipColors("purple", [
    "#8347b9",
    "#8145b5",
  ]),
  '.cm-expression-chip[data-target="parameter"]::before': {
    borderRadius: "1px",
    transform: "rotate(45deg)",
  },
  '.cm-expression-chip[data-target="metric"]': chipColors("green", [
    "#2b9a66",
    "#218358",
  ]),
  '.cm-expression-chip[data-target="metric"]::before': {
    width: "7px",
    height: "2px",
    borderRadius: "1px",
    verticalAlign: "3px",
  },
  // A name the expression gives itself: neutral, with no mark.
  '.cm-expression-chip[data-target="local"], .cm-expression-property-joined[data-target="local"]':
    {
      "--chip-fill": "var(--colors-neutral-a30, rgba(0, 0, 0, 0.06))",
      "--chip-line": "var(--colors-neutral-a50, rgba(0, 0, 0, 0.12))",
      "--chip-ink": textColor,
    },
  '.cm-expression-chip[data-target="local"]::before': { display: "none" },
  // An attribute belongs to the tokens of a place: the place's colour, unfilled.
  '.cm-expression-chip[data-target="attribute"]': {
    "--chip-fill": "transparent",
  },
  '.cm-expression-chip[data-target="attribute"]::before': { display: "none" },
  // The dot an attribute is read by, drawn in its chip: a round dot at the
  // centre of the curve the chip starts with, which is half its height.
  ".cm-expression-chip[data-dotted]": { paddingLeft: "14px" },
  '.cm-expression-chip[data-target="attribute"][data-dotted]::before': {
    display: "block",
    position: "absolute",
    left: "9px",
    top: "50%",
    width: "3px",
    height: "3px",
    margin: "0",
    transform: "translate(-50%, -50%)",
    backgroundColor: "var(--chip-ink)",
  },
  // A chip in a stretch in error carries the line on, and the chip that is
  // the error itself also takes its colour.
  ".cm-expression-chip[data-error]": errorLine,
  '.cm-expression-chip[data-error="own"][data-target]': chipColors("red", [
    "#dc3e42",
    "#ce2c31",
  ]),
  // A function node: one frame around the name, the arguments and the
  // closing parenthesis, in a wash of the colour of its kind. A node inside
  // another is a lower frame, by its padding.
  ".cm-expression-node": {
    "--node-inset": "6px",
    // Set on every node: a node of no known kind inside another does not
    // take its colours.
    ...plainNodeColors,
    paddingBlock: "var(--node-inset)",
    backgroundColor: "var(--node-tint)",
    // The top and bottom edges of the frame, drawn by every part of it.
    boxShadow: "inset 0 1px var(--node-line), inset 0 -1px var(--node-line)",
  },
  '.cm-expression-node[data-depth="1"]': { "--node-inset": "4px" },
  '.cm-expression-node[data-depth="2"]': { "--node-inset": "2.5px" },
  ...nodeGroupColors(".cm-expression-node"),
  // The name and the closing parenthesis are written in the ink of the kind.
  ".cm-expression-node-head, .cm-expression-node-tail": {
    color: "var(--node-ink)",
    fontWeight: "500",
  },
  ".cm-expression-node-head": {
    paddingLeft: "6px",
    marginLeft: "1px",
    borderRadius: "7px 0 0 7px",
    boxShadow:
      "inset 0 1px var(--node-line), inset 0 -1px var(--node-line), inset 1px 0 var(--node-line)",
  },
  ".cm-expression-node-tail": {
    paddingRight: "6px",
    marginRight: "1px",
    borderRadius: "0 7px 7px 0",
    boxShadow:
      "inset 0 1px var(--node-line), inset 0 -1px var(--node-line), inset -1px 0 var(--node-line)",
  },
  ".cm-expression-keyword": { fontWeight: "500" },
  ".cm-expression-binding": { color: "var(--colors-neutral-s90, #52525b)" },
  ".cm-expression-binding-value": {
    marginLeft: "12px",
    padding: "1px 7px",
    borderRadius: "999px",
    backgroundColor: "var(--colors-neutral-a10, rgba(0, 0, 0, 0.04))",
    color: "var(--colors-neutral-s90, #52525b)",
    fontSize: "12px",
  },
  ".cm-expression-number": { color: "var(--colors-neutral-s120)" },
  // The names a function gives its token and its result so far.
  ".cm-expression-parameter": {
    fontStyle: "italic",
    color: "var(--colors-neutral-s100, #52525b)",
  },
  ".cm-expression-arrow": { color: "var(--colors-neutral-s80, #a1a1aa)" },
  // What a list has after its dot, and the dot an attribute is read by.
  ".cm-expression-property": {
    color: "var(--colors-neutral-s110, #646464)",
  },
  ".cm-expression-path-dot": {
    fontWeight: "600",
    color: "var(--colors-neutral-s110, #646464)",
  },
  ".cm-expression-error": errorLine,
  // The completion list. The selectors repeat CodeMirror's own, which a
  // shorter one would lose to.
  ".cm-tooltip.cm-tooltip-autocomplete": {
    ...floatingBox,
    borderRadius: "10px",
    padding: "4px",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    minWidth: "264px",
    maxHeight: "280px",
    fontFamily: "var(--fonts-body, inherit)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section": {
    display: "block",
    padding: "8px 8px 4px",
    borderBottom: "none",
    fontSize: "10px",
    fontWeight: "600",
    lineHeight: "14px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "var(--colors-neutral-s90, #71717a)",
    opacity: "1",
  },
  // A rule between two sections, in place of one under every heading.
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section:not(:first-child)":
    {
      marginTop: "4px",
      paddingTop: "10px",
      borderTop: "1px solid var(--colors-neutral-a20, rgba(0, 0, 0, 0.08))",
    },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "5px 8px",
    borderRadius: "6px",
    fontSize: "13px",
    lineHeight: "18px",
    color: "var(--colors-neutral-s120, #18181b)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--colors-blue-a20, rgba(59, 130, 246, 0.14))",
    color: "var(--colors-neutral-s120, #18181b)",
  },
  ".cm-completionLabel": {
    flex: "1",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  ".cm-completionDetail": {
    marginLeft: "16px",
    fontFamily: "var(--fonts-mono, monospace)",
    fontSize: "11px",
    fontStyle: "normal",
    color: "var(--colors-neutral-s90, #71717a)",
  },
  // The mark before a name is the one its chip carries, and a function's is
  // the colour of its node.
  ".cm-completionIcon": {
    display: "inline-flex",
    flex: "0 0 14px",
    alignItems: "center",
    justifyContent: "center",
    width: "14px",
    height: "14px",
    padding: "0",
    fontFamily: "var(--fonts-mono, monospace)",
    fontSize: "12px",
    fontWeight: "600",
    color: "var(--colors-neutral-s90, #71717a)",
    opacity: "1",
  },
  ".cm-completionIcon::after": { content: '""', display: "block" },
  ".cm-completionIcon-place::after": {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    backgroundColor: "var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-parameter::after": {
    width: "7px",
    height: "7px",
    borderRadius: "1px",
    transform: "rotate(45deg)",
    backgroundColor: "var(--colors-purple-s100, #6d28d9)",
  },
  ".cm-completionIcon-metric::after": {
    width: "9px",
    height: "2px",
    borderRadius: "1px",
    backgroundColor: "var(--colors-green-s100, #047857)",
  },
  ".cm-completionIcon-attribute::after": {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    boxShadow: "inset 0 0 0 1.5px var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-local::after": {
    width: "9px",
    height: "9px",
    borderRadius: "3px",
    boxShadow: "inset 0 0 0 1.5px var(--colors-neutral-s90, #71717a)",
  },
  ".cm-completionIcon-property::after": {
    content: '"#"',
    color: "var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-parameter-name::after": {
    content: '"x"',
    fontStyle: "italic",
  },
  ".cm-completionIcon-function::after": { content: '"ƒ"' },
  ".cm-completionIcon-math": { color: "var(--colors-orange-s100, #9a3412)" },
  ".cm-completionIcon-logic": { color: "var(--colors-pink-s100, #9d174d)" },
  ".cm-completionIcon-time": { color: "var(--colors-yellow-s100, #854d0e)" },
  ".cm-completionIcon-tokens": { color: "var(--colors-blue-s100, #1d4ed8)" },
  ".cm-completionIcon-keyword::after": { content: '"="' },
  // CodeMirror sets the width left beside the list on the element itself.
  ".cm-tooltip.cm-completionInfo": {
    ...floatingBox,
    maxWidth: "260px !important",
    margin: "0 6px",
    padding: "8px 12px",
    lineHeight: "1.45",
  },
  ".cm-tooltip.cm-expression-hint": {
    ...floatingBox,
    maxWidth: "340px",
    padding: "6px 10px",
    lineHeight: "1.4",
    whiteSpace: "normal",
  },
  ".cm-tooltip.cm-expression-hint-compact": {
    maxWidth: "none",
    padding: "3px 8px",
    whiteSpace: "nowrap",
    boxShadow: "0 2px 8px rgba(0, 0, 0, 0.08)",
  },
  // The completion list has the side of the text it opens on to itself.
  "&:has(.cm-tooltip-autocomplete.cm-tooltip-below) .cm-expression-hint.cm-tooltip-below":
    { visibility: "hidden" },
  "&:has(.cm-tooltip-autocomplete.cm-tooltip-above) .cm-expression-hint.cm-tooltip-above":
    { visibility: "hidden" },
  ".cm-expression-hint-signature": {
    fontFamily: "var(--fonts-mono, monospace)",
    color: "var(--colors-neutral-s90)",
  },
  ".cm-expression-hint-active": {
    fontWeight: "700",
    color: "var(--colors-neutral-s120)",
  },
  ".cm-expression-hint-description": {
    marginTop: "2px",
    color: "var(--colors-neutral-s90)",
  },
});
