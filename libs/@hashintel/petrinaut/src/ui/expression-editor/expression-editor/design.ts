/**
 * What differs between two looks of the expression field: how a call is
 * framed, how a long text takes several lines, and how the field leaves its
 * text. Everything else is the same for every design.
 */
import { EditorView } from "@codemirror/view";

import { functionNodes } from "./decorations";
import { analysisField } from "./state";

import type { Extension } from "@codemirror/state";

export type FieldDesign = {
  /** What the design draws and binds, placed where the frames of calls go. */
  extensions: Extension;
  /**
   * The text the field leaves when the keyboard goes: null where the text
   * does not parse, and for a design that leaves the text as written.
   */
  formatted: ((view: EditorView) => string | null) | null;
};

/** The field as it is in the editor: frames drawn on the text, wrapped where the line ends. */
export const classicDesign: FieldDesign = {
  extensions: [functionNodes, EditorView.lineWrapping],
  formatted: (view) => view.state.field(analysisField).formatted,
};
