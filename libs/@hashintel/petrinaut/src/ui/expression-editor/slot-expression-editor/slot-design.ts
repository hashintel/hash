/**
 * The field as the slot editor uses it: it holds the whole text and shows
 * one stretch of it, the slot being written. Only the slot can be edited,
 * so the names, the completion and the checks are those of the whole text,
 * at the place the slot has in it.
 */
import { undoDepth } from "@codemirror/commands";
import {
  EditorSelection,
  EditorState,
  Prec,
  StateField,
} from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";

import { callFrames } from "../expression-editor/designs/inline";
import { placeholders } from "../expression-editor/designs/placeholders";
import { refined } from "../expression-editor/designs/refined";

import type { FieldDesign } from "../expression-editor/design";
import type { Span } from "./operations";

const hidden = Decoration.replace({});

const slotTheme = EditorView.theme({
  "&.cm-editor.cm-design-slot": {
    display: "inline-flex",
    maxWidth: "100%",
    minWidth: "32px",
    verticalAlign: "middle",
    border: "none",
    borderRadius: "6px",
    backgroundColor: "var(--colors-neutral-s00, #ffffff)",
    boxShadow:
      "0 0 0 1.5px var(--colors-blue-s80, #5eb1ef), 0 1px 4px rgba(0, 0, 0, 0.12)",
  },
  "&.cm-editor.cm-design-slot.cm-focused": { outline: "none" },
  "&.cm-design-slot .cm-scroller": { lineHeight: "24px", overflowX: "auto" },
  "&.cm-design-slot .cm-content": { padding: "0 5px" },
  "&.cm-design-slot .cm-expression-frame": { "--frame-inset": "3px" },
});

/**
 * A design that shows `initial` of the text and lets nothing else be
 * edited. `done` is told the slot as it is when the keys or the keyboard
 * leave it, and `cancelled` when Esc gives the edit up, or undo with nothing
 * typed left to undo.
 */
export const slotDesign = ({
  initial,
  done,
  cancelled,
}: {
  initial: Span;
  done: (slot: Span, text: string, advance: boolean) => void;
  cancelled: () => void;
}): { design: FieldDesign; slotOf: (state: EditorState) => Span } => {
  const slotField = StateField.define<Span>({
    create: () => initial,
    // What is typed at either end of the slot is part of it.
    update: (slot, transaction) => ({
      from: transaction.changes.mapPos(slot.from, -1),
      to: transaction.changes.mapPos(slot.to, 1),
    }),
    provide: (field) =>
      EditorView.decorations.compute([field, "doc"], (state) => {
        const { from, to } = state.field(field);
        return Decoration.set([
          ...(from > 0 ? [hidden.range(0, from)] : []),
          ...(to < state.doc.length
            ? [hidden.range(to, state.doc.length)]
            : []),
        ]);
      }),
  });
  const finish =
    (advance: boolean) =>
    (view: EditorView): boolean => {
      done(view.state.field(slotField), view.state.doc.toString(), advance);
      return true;
    };
  return {
    slotOf: (state) => state.field(slotField),
    design: {
      extensions: [
        slotField,
        // The text around the slot is not there to edit.
        EditorState.changeFilter.of((transaction) => {
          const { from, to } = transaction.startState.field(slotField);
          return [0, from, to, transaction.startState.doc.length];
        }),
        EditorState.transactionFilter.of((transaction) => {
          if (!transaction.selection && !transaction.docChanged) {
            return transaction;
          }
          const slot = transaction.startState.field(slotField);
          const from = transaction.changes.mapPos(slot.from, -1);
          const to = transaction.changes.mapPos(slot.to, 1);
          const { anchor, head } = transaction.newSelection.main;
          const within = (position: number) =>
            Math.min(Math.max(position, from), to);
          return anchor === within(anchor) && head === within(head)
            ? transaction
            : [
                transaction,
                {
                  selection: EditorSelection.range(
                    within(anchor),
                    within(head),
                  ),
                  sequential: true,
                },
              ];
        }),
        // Under the keys of the completion list, which Enter and Esc go to
        // first while it is open, and over those of the field.
        Prec.high(
          keymap.of([
            { key: "Enter", run: finish(true) },
            { key: "Tab", run: finish(true) },
            {
              key: "Escape",
              run: () => {
                cancelled();
                return true;
              },
            },
            // With nothing typed left to undo, the step before is opening
            // the slot: undo gives it up.
            {
              key: "Mod-z",
              run: (view) => {
                if (undoDepth(view.state) > 0) {
                  return false;
                }
                cancelled();
                return true;
              },
            },
          ]),
        ),
        callFrames((state) => state.field(slotField)),
        placeholders,
        refined,
        EditorView.editorAttributes.of({ class: "cm-design-slot" }),
        slotTheme,
      ],
      formatted: null,
    },
  };
};
