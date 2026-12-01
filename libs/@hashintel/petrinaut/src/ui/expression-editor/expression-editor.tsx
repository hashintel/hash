import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useId, useRef, useState } from "react";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  analyzeExpression,
  evaluateExpression,
  valuesOfModel,
  type ExpressionDiagnostic,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
  type ExpressionTrace,
} from "@hashintel/petrinaut-core";

import { expressionExtensions } from "./expression-editor/extensions";
import { iconButtonStyle } from "./expression-editor/icon-button";
import { PromptBar } from "./expression-editor/prompt-bar";
import {
  ResultRow,
  type ExpressionResult,
} from "./expression-editor/result-row";
import { setContext } from "./expression-editor/state";

import type { ExpressionAssistant } from "./expression-editor/assistant";

const fieldStyle = css({
  position: "relative",
  // The text ends before the button that stands at the end of the field.
  '&[data-assist="true"] .cm-content': { paddingRight: "[38px]" },
  // On the text, the button takes a stronger hover than in the request bar.
  "& > button": {
    position: "absolute",
    top: "[8px]",
    right: "[8px]",
    _hover: { backgroundColor: "neutral.a30" },
  },
});

/** A run a constraint is judged on, with what the row under the field calls it. */
type ExpressionRun = { trace: ExpressionTrace; name: string };

/** How long a text must rest before the row under the field raises its error. */
const errorDelay = 600;

/** The text as it was `delay` ms ago, or now where it has not changed since. */
const useSettled = (text: string, delay: number): string => {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return settled;
};

const resultOf = ({
  text,
  model,
  target,
  dialect,
  valueContext,
  run,
  errorsShown,
  typingAt,
  focused,
}: {
  text: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
  valueContext: string;
  run: ExpressionRun | undefined;
  errorsShown: boolean;
  typingAt: number | null;
  focused: boolean;
}): ExpressionResult => {
  const { tree, references, diagnostics, type, lowered } = analyzeExpression(
    text,
    model,
    target,
    dialect,
  );
  if (tree === null) {
    return { kind: "empty", target: target.kind };
  }
  const error = diagnostics.find(
    (diagnostic) => diagnostic.severity === "error",
  );
  if (error) {
    // An error reads as unfinished until the text rests, and for as long as
    // the caret stands at the end of the name it is about.
    return errorsShown && error.to !== typingAt
      ? { kind: "error", diagnostic: error }
      : { kind: "incomplete", diagnostic: { ...error, message: "" } };
  }
  const [incomplete] = diagnostics;
  if (incomplete) {
    // Unfinished is a state of writing: a field that is left has an error.
    return { kind: focused ? "incomplete" : "error", diagnostic: incomplete };
  }
  if (target.kind === "metric") {
    const value = evaluateExpression(tree, references, valuesOfModel(model));
    return {
      kind: "number",
      value: typeof value === "number" ? value : null,
      on: valueContext,
    };
  }
  if (run) {
    const holds = evaluateExpression(tree, references, {
      trace: run.trace,
      at: 0,
    });
    return {
      kind: "condition",
      holds: typeof holds === "boolean" ? holds : null,
      on: run.name,
    };
  }
  if (type?.temporal) {
    return {
      kind: "awaitsRun",
      horizon: lowered?.kind === "constraint" ? lowered.program.horizon : null,
    };
  }
  const holds = evaluateExpression(tree, references, valuesOfModel(model));
  return {
    kind: "condition",
    holds: typeof holds === "boolean" ? holds : null,
    on: valueContext,
  };
};

/**
 * A text field for an expression: a metric or a constraint, by `target`.
 * Names the model has are drawn as chips, a list completes names and
 * functions, a hint shows the arguments of the function being written, a
 * part that does not check is underlined, and the row under the field gives
 * the value or the first error.
 */
export const ExpressionEditor: React.FC<{
  value: string;
  onChange: (text: string) => void;
  /** The names the expression may use, each with the value it has now. */
  model: ExpressionModel;
  target: ExpressionTarget;
  /**
   * How the text is written: functions before their arguments, or what
   * works on a list as a method of it. A formula where it is not said.
   */
  dialect?: ExpressionDialect;
  /** What the model's values are, as the result row words it: "the initial marking". */
  valueContext: string;
  /** A run to judge a constraint on. Without one, a constraint that reads a run is only checked. */
  run?: ExpressionRun;
  readOnly?: boolean;
  label: string;
  /**
   * Who writes the expression from a request in words. With one, a button
   * at the end of the field turns the field into the request. None where it
   * is not given.
   */
  assistant?: ExpressionAssistant;
}> = ({
  value,
  onChange,
  model,
  target,
  dialect = "formula",
  valueContext,
  run,
  readOnly = false,
  label,
  assistant,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const refocusRef = useRef(false);
  const settledText = useSettled(value, errorDelay);
  const [typingAt, setTypingAt] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [promptRequested, setPromptRequested] = useState(false);
  const rowId = useId();
  const targetKind = target.kind;
  const assists = assistant !== undefined && !readOnly;
  // A field that turns read-only while the request is open shows its text.
  const prompting = assists && promptRequested;

  // CodeMirror is the external system here: the view is made once per
  // mount, label, read-only state, style and kind of target, and told of the
  // props that change after it.
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: expressionExtensions({
          context: { model, target, dialect },
          readOnly,
          label,
          describedBy: rowId,
          onChange: (text) => onChangeRef.current(text),
          onTypingChange: setTypingAt,
          onFocusChange: setFocused,
        }),
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
      // A destroyed view sends no blur: the next one starts unfocused.
      setTypingAt(null);
      setFocused(false);
    };
    // The view is created for a mount; `value`, `model` and `target` reach
    // it below.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [readOnly, label, rowId, targetKind, dialect]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      // The text the owner gave is neither reported back to it as an edit
      // nor undone by the undo of the field.
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: [
          Transaction.remote.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: setContext.of({ model, target, dialect }),
    });
  }, [model, target, dialect]);

  const applyFix = (diagnostic: ExpressionDiagnostic) => {
    const view = viewRef.current;
    if (!view || !diagnostic.fix) {
      return;
    }
    view.dispatch({
      changes: {
        from: diagnostic.from,
        to: diagnostic.to,
        insert: diagnostic.fix.replacement,
      },
      selection: {
        anchor: diagnostic.from + diagnostic.fix.replacement.length,
      },
    });
    view.focus();
  };

  // The keyboard goes back to the text once the request is gone and the
  // text is drawn again: a hidden text cannot take it.
  useEffect(() => {
    if (!prompting && refocusRef.current) {
      refocusRef.current = false;
      viewRef.current?.focus();
    }
  }, [prompting]);

  const showText = () => {
    refocusRef.current = true;
    setPromptRequested(false);
  };

  /** The expression the assistant wrote replaces the text, as one edit that can be undone. */
  const applyWritten = (expression: string) => {
    const view = viewRef.current;
    view?.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: expression },
      selection: { anchor: expression.length },
      userEvent: "input.assist",
    });
    showText();
  };

  return (
    <div>
      <div className={fieldStyle} data-assist={assists}>
        {/* The text stays mounted under the request: its history is what undoes an expression that was written. */}
        <div ref={hostRef} hidden={prompting} />
        {assists && !prompting ? (
          <button
            type="button"
            className={iconButtonStyle}
            aria-label="Write with the assistant"
            title="Write with the assistant"
            onClick={() => setPromptRequested(true)}
          >
            <Icon name="sparkles" size="xs" />
          </button>
        ) : null}
        {prompting ? (
          <PromptBar
            assistant={assistant}
            current={value}
            model={model}
            target={target}
            dialect={dialect}
            onWritten={applyWritten}
            onClose={showText}
          />
        ) : null}
      </div>
      {prompting ? null : (
        <ResultRow
          id={rowId}
          result={resultOf({
            text: value,
            model,
            target,
            dialect,
            valueContext,
            run,
            // A field that is left is judged at once: only writing waits.
            errorsShown: !focused || settledText === value,
            typingAt,
            focused,
          })}
          onFix={applyFix}
        />
      )}
    </div>
  );
};
