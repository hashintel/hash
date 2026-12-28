/**
 * The state of the expression editor that the decorations, the completion
 * and the hint read: the model and target the text is checked against, the
 * analysis of the text, the name being typed and whether the field has the
 * keyboard.
 */
import { completionStatus } from "@codemirror/autocomplete";
import {
  StateEffect,
  StateField,
  Transaction,
  type StateEffectType,
} from "@codemirror/state";

import {
  analyzeExpression,
  type ExpressionAnalysis,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

/** What the text is checked against, and what it is for. */
export type EditorContext = {
  model: ExpressionModel;
  target: ExpressionTarget;
};

/** A field that holds the value the last effect of its type set. */
const fieldSetBy = <Value>(effect: StateEffectType<Value>, initial: Value) =>
  StateField.define<Value>({
    create: () => initial,
    update: (value, transaction) =>
      transaction.effects.find((candidate) => candidate.is(effect))?.value ??
      value,
  });

/** Replaces the model and the target the text is checked against. */
export const setContext = StateEffect.define<EditorContext>();

/** The model and the target the text is checked against. */
export const contextField = fieldSetBy(setContext, {
  model: { places: [], parameters: [], metrics: [] },
  target: { kind: "metric" },
});

/** Says that the field took or lost the keyboard. */
export const setFocused = StateEffect.define<boolean>();

/** Whether the field has the keyboard: the argument hint shows only then. */
export const focusedField = fieldSetBy(setFocused, false);

/** Ends the typing: every name the text holds is judged. */
export const settleTyping = StateEffect.define<null>();

const wordCharacter = /\w/u;

/**
 * Whether a deletion took letters off a name and left the caret on what is
 * left of it: the name is as unfinished as one being typed.
 */
const shortensAName = (transaction: Transaction): boolean => {
  const { head } = transaction.newSelection.main;
  if (!wordCharacter.test(transaction.state.sliceDoc(head - 1, head))) {
    return false;
  }
  let tookLetters = false;
  transaction.changes.iterChanges((from, to) => {
    tookLetters ||= wordCharacter.test(
      transaction.startState.sliceDoc(from, to),
    );
  });
  return tookLetters;
};

/**
 * Where the caret stands right after typing: the end of the name being
 * written, which is not yet drawn as a chip or marked as an error. Null once
 * the caret moves or the field loses focus.
 */
export const typingField = StateField.define<number | null>({
  create: () => null,
  update: (typingAt, transaction) => {
    if (transaction.effects.some((effect) => effect.is(settleTyping))) {
      return null;
    }
    if (transaction.docChanged) {
      return transaction.isUserEvent("input.type") ||
        (transaction.isUserEvent("delete") && shortensAName(transaction))
        ? transaction.newSelection.main.head
        : null;
    }
    return transaction.selection ? null : typingAt;
  },
});

/**
 * Whether the text the field holds was edited in it since the field was last
 * left: leaving it formats the text only then, so that a field only looked
 * at changes nothing. A text the owner gives is one nobody edited here,
 * whatever was typed before it.
 */
export const editedField = StateField.define<boolean>({
  create: () => false,
  update: (edited, transaction) => {
    if (transaction.effects.some((effect) => effect.is(settleTyping))) {
      return false;
    }
    return transaction.docChanged
      ? !transaction.annotation(Transaction.remote)
      : edited;
  },
});

/**
 * Whether the completion list is open or about to be. A field of its own, so
 * that the hint can depend on it.
 */
export const listOpenField = StateField.define<boolean>({
  create: () => false,
  update: (_open, transaction) => completionStatus(transaction.state) !== null,
});

/** The analysis of the text, computed again when the text or its context changes. */
export const analysisField = StateField.define<ExpressionAnalysis>({
  create: (state) => {
    const { model, target } = state.field(contextField);
    return analyzeExpression(state.doc.toString(), model, target);
  },
  update: (analysis, transaction) => {
    if (
      !transaction.docChanged &&
      !transaction.effects.some((effect) => effect.is(setContext))
    ) {
      return analysis;
    }
    const { model, target } = transaction.state.field(contextField);
    return analyzeExpression(transaction.newDoc.toString(), model, target);
  },
});
