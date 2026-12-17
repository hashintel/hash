import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import {
  applySettings,
  expressionExtensions,
  replaceText,
} from "./expression-editor/extensions";
import { errorDelay, resultOf, useSettled } from "./expression-editor/result";
import { ResultRow } from "./expression-editor/result-row";
import { contextField, setContext } from "./expression-editor/state";

import type {
  ExpressionDiagnostic,
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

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
  /** What the model's values are, as the result row words it: "the initial marking". */
  valueContext: string;
  readOnly?: boolean;
  label: string;
}> = ({
  value,
  onChange,
  model,
  target,
  valueContext,
  readOnly = false,
  label,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const settledText = useSettled(value, errorDelay);
  const [typingAt, setTypingAt] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const rowId = useId();
  const targetKind = target.kind;

  const reportChange = useEffectEvent(onChange);
  /** The editor, made from the props of the render that mounts it. */
  const createView = useEffectEvent(
    (parent: HTMLDivElement) =>
      new EditorView({
        parent,
        state: EditorState.create({
          doc: value,
          extensions: expressionExtensions({
            context: { model, target },
            settings: {
              readOnly,
              label,
              describedBy: rowId,
              kind: targetKind,
            },
            onChange: (text) => reportChange(text),
            onTypingChange: setTypingAt,
            onFocusChange: setFocused,
          }),
        }),
      }),
  );

  // CodeMirror is the external system here: one editor for as long as the
  // field is mounted, told below of each prop that changes after it.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const view = createView(host);
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (viewRef.current) {
      replaceText(viewRef.current, value);
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    const context = view?.state.field(contextField);
    if (view && (context?.model !== model || context.target !== target)) {
      view.dispatch({ effects: setContext.of({ model, target }) });
    }
  }, [model, target]);

  useEffect(() => {
    if (viewRef.current) {
      applySettings(viewRef.current, {
        readOnly,
        label,
        describedBy: rowId,
        kind: targetKind,
      });
    }
  }, [readOnly, label, rowId, targetKind]);

  /**
   * Applies the fix of an error. A field that cannot be edited has none, so
   * the row under it offers none.
   */
  const applyFix = readOnly
    ? undefined
    : (diagnostic: ExpressionDiagnostic) => {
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

  return (
    <div>
      <div ref={hostRef} />
      <ResultRow
        id={rowId}
        result={resultOf({
          text: value,
          model,
          target,
          valueContext,
          // A field that is left is judged at once: only writing waits.
          errorsShown: !focused || settledText === value,
          typingAt,
          focused,
        })}
        onFix={applyFix}
      />
    </div>
  );
};
