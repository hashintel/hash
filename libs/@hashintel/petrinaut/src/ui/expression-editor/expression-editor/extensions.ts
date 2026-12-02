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
import { EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";

import { argumentHint, completeNames } from "./completion";
import {
  bindingValues,
  chipField,
  errorMarks,
  markedErrors,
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

import type { FieldDesign } from "./design";
import type {
  ExpressionDialect,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

const placeholders: Record<
  ExpressionDialect,
  Record<ExpressionTarget["kind"], string>
> = {
  formula: {
    metric: "RATIO(Infected.count, Susceptible.count + Infected.count)",
    constraint: "ALWAYS(Infected.count < 500, 0, 100)",
  },
  fluent: {
    metric: "Queue.filter(.wait > 10).count",
    constraint: "always(Infected.count < 500, 0, 100)",
  },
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

export const expressionExtensions = ({
  context,
  design,
  readOnly,
  label,
  describedBy,
  onChange,
  onTypingChange,
  onFocusChange,
}: {
  context: EditorContext;
  design: FieldDesign;
  readOnly: boolean;
  label: string;
  /** The id of the row under the field, which says what is wrong with the text. */
  describedBy: string;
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
  design.extensions,
  errorMarks,
  bindingValues,
  argumentHint,
  history(),
  closeBrackets(),
  autocompletion({ override: [completeNames] }),
  keymap.of([
    ...closeBracketsKeymap,
    ...completionKeymap,
    ...historyKeymap,
    ...defaultKeymap,
  ]),
  placeholder(placeholders[context.dialect][context.target.kind]),
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
  EditorView.contentAttributes.of((view) => ({
    "aria-label": label,
    "aria-multiline": "true",
    "aria-describedby": describedBy,
    "aria-invalid": String(markedErrors(view.state).length > 0),
  })),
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
    // a text that parses and was edited is left formatted, as a spreadsheet
    // leaves a formula.
    blur: (_event, view) => {
      closeCompletion(view);
      const text = view.state.doc.toString();
      const formatted = design.formatted?.(view) ?? null;
      const formats =
        view.state.field(editedField) &&
        formatted !== null &&
        formatted !== text &&
        !readOnly;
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
