/**
 * What the prototypes of the field share beyond the field itself: one font
 * for text and chips, and a selection and a caret the field draws itself.
 */
import { drawSelection, EditorView } from "@codemirror/view";

import { textColor } from "../theme";

import type { Extension } from "@codemirror/state";

/**
 * The font of the field. `--expression-font` is set by what hosts the
 * field, and the body font is used where it is not: text, chips and the
 * names of functions are one family at one size.
 */
const fontFamily =
  "var(--expression-font, var(--fonts-body, 'Inter Variable', sans-serif))";

const refinedTheme = EditorView.theme({
  "&.cm-editor.cm-expression-refined": {
    fontFamily,
    fontSize: "13px",
    // Digits of one width, so a number does not shift as it is typed, and
    // no ligature: `=>` and `<=` are read as the two characters they are.
    fontVariantNumeric: "tabular-nums",
    fontVariantLigatures: "none",
  },
  "&.cm-expression-refined .cm-expression-chip, &.cm-expression-refined .cm-expression-property-joined":
    { fontFamily: "inherit", fontSize: "13px", textIndent: "0" },
  // The selection is one band over the text, chips and frames alike. It is
  // drawn above them and multiplied in, so a chip does not cut a hole in it.
  "&.cm-expression-refined .cm-selectionLayer": {
    zIndex: "1 !important",
    mixBlendMode: "multiply",
    pointerEvents: "none",
  },
  "&.cm-expression-refined .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "var(--colors-neutral-a30, #e4e4e7) !important",
  },
  "&.cm-expression-refined.cm-focused .cm-selectionLayer .cm-selectionBackground":
    {
      backgroundColor:
        "color-mix(in oklab, var(--colors-blue-s100, #0588f0) 24%, white) !important",
    },
  "&.cm-expression-refined .cm-cursor": {
    borderLeft: `1.5px solid ${textColor}`,
    marginLeft: "-0.75px",
  },
});

/** One font, and a selection and a caret drawn by the field. */
export const refined: Extension = [
  drawSelection({ cursorBlinkRate: 1100 }),
  EditorView.editorAttributes.of({ class: "cm-expression-refined" }),
  refinedTheme,
];
