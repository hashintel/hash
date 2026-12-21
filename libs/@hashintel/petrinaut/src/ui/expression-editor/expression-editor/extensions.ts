/**
 * The CodeMirror extensions of the expression editor: its state, what it
 * draws, its completion and hint, its keys and its look, in one list.
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  Compartment,
  EditorState,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";

import { argumentHint, completeNames } from "./completion";
import {
  chipField,
  errorMarks,
  functionNodes,
  syntaxMarks,
} from "./decorations";
import {
  analysisField,
  contextField,
  editedField,
  focusedField,
  listOpenField,
  setFocused,
  settleTyping,
  typingField,
  type EditorContext,
} from "./state";
import { theme } from "./theme";
import { endsWhereTyped } from "./typing";

import type { ExpressionTarget } from "@hashintel/petrinaut-core";

const placeholders: Record<ExpressionTarget["kind"], string> = {
  metric: "RATIO(Infected, Susceptible + Infected)",
  constraint: "ALWAYS[0, 100](Infected < 500)",
};

/**
 * Sets the caret of the page again where it already is. A key that changes
 * the frames around the caret has them redrawn, and the selection the page
 * reports then moves with the redrawn nodes while the caret the browser
 * types at stays behind: the next key would land a node too early. Setting
 * the selection brings the two together.
 */
const settleCaret = (view: EditorView): void => {
  const selection = view.dom.ownerDocument.getSelection();
  const { anchorNode } = selection ?? {};
  if (
    selection?.isCollapsed &&
    anchorNode &&
    view.contentDOM.contains(anchorNode)
  ) {
    selection.collapse(anchorNode, selection.anchorOffset);
  }
};

/** What the owner of a field says of it, beside its text and what the text is checked against. */
export type FieldSettings = {
  readOnly: boolean;
  label: string;
  /** The id of the row under the field, which says what is wrong with the text. */
  describedBy: string;
  kind: ExpressionTarget["kind"];
};

/** Holds what follows the settings of the owner, which change while the field is mounted. */
const settingsCompartment = new Compartment();

/** Holds the undo of the field, which a text given by the owner empties. */
const historyCompartment = new Compartment();

/**
 * Whether the field says its text is in error, as the row under it does: it
 * holds an error other than the one on the name being written, or it was
 * left with a text that is unfinished.
 */
const inError = (state: EditorState): boolean => {
  const typingAt = state.field(typingField);
  const text = state.doc.toString();
  const focused = state.field(focusedField);
  return state
    .field(analysisField)
    .diagnostics.some((diagnostic) =>
      diagnostic.severity === "error"
        ? !endsWhereTyped(text, diagnostic.to, typingAt)
        : !focused,
    );
};

const settingsExtensions = ({
  readOnly,
  label,
  describedBy,
  kind,
}: FieldSettings): Extension => [
  placeholder(placeholders[kind]),
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
  EditorView.contentAttributes.of((view) => ({
    "aria-label": label,
    "aria-multiline": "true",
    "aria-describedby": describedBy,
    "aria-invalid": String(inError(view.state)),
  })),
];

/** Gives a mounted field the settings of its owner. */
export const applySettings = (
  view: EditorView,
  settings: FieldSettings,
): void =>
  view.dispatch({
    effects: settingsCompartment.reconfigure(settingsExtensions(settings)),
  });

/**
 * Gives a field the text of its owner, where it holds another. The owner is
 * not told of it as an edit, and the undo of the field starts again: the
 * steps it holds were made on a text that is gone.
 */
export const replaceText = (view: EditorView, text: string): void => {
  if (view.state.doc.toString() === text) {
    return;
  }
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    annotations: Transaction.remote.of(true),
    effects: historyCompartment.reconfigure([]),
  });
  view.dispatch({ effects: historyCompartment.reconfigure(history()) });
};

/**
 * Everything an expression field is made of: the state it keeps, how the
 * text is drawn, completion and the argument hint, the keys, and what the
 * owner is told of.
 */
export const expressionExtensions = ({
  context,
  settings,
  onChange,
  onTypingChange,
  onFocusChange,
}: {
  context: EditorContext;
  settings: FieldSettings;
  onChange: (text: string) => void;
  /** Told where the name being typed ends, and null once it is judged. */
  onTypingChange: (typingAt: number | null) => void;
  onFocusChange: (focused: boolean) => void;
}): Extension[] => [
  contextField.init(() => context),
  typingField,
  editedField,
  focusedField,
  listOpenField,
  analysisField,
  chipField,
  // Ahead of the nodes, so that its marks are the inner ones: `.count` as
  // half of a pill is a box of its own, and has to sit whole inside a frame.
  syntaxMarks,
  functionNodes,
  EditorView.lineWrapping,
  errorMarks,
  argumentHint,
  historyCompartment.of(history()),
  closeBrackets(),
  autocompletion({ override: [completeNames] }),
  keymap.of([
    ...closeBracketsKeymap,
    ...completionKeymap,
    ...historyKeymap,
    ...defaultKeymap,
  ]),
  settingsCompartment.of(settingsExtensions(settings)),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) {
      if (
        !update.transactions.some((transaction) =>
          transaction.annotation(Transaction.remote),
        )
      ) {
        onChange(update.state.doc.toString());
      }
      if (update.view.hasFocus && !update.view.composing) {
        settleCaret(update.view);
      }
    }
    const typingAt = update.state.field(typingField);
    if (typingAt !== update.startState.field(typingField)) {
      onTypingChange(typingAt);
    }
    const focused = update.state.field(focusedField);
    if (focused !== update.startState.field(focusedField)) {
      onFocusChange(focused);
    }
  }),
  EditorView.domEventHandlers({
    focus: (_event, view) => {
      view.dispatch({ effects: setFocused.of(true) });
    },
    // Leaving the field ends the typing: every name it holds is judged, and
    // a text that checks and was edited is left formatted, as a spreadsheet
    // leaves a formula.
    blur: (_event, view) => {
      closeCompletion(view);
      const text = view.state.doc.toString();
      const { formatted } = view.state.field(analysisField);
      const formats =
        view.state.field(editedField) &&
        formatted !== null &&
        formatted !== text &&
        !view.state.readOnly;
      view.dispatch({
        effects: [settleTyping.of(null), setFocused.of(false)],
        ...(formats
          ? {
              changes: { from: 0, to: text.length, insert: formatted },
              userEvent: "format",
            }
          : {}),
      });
    },
  }),
  theme,
];
