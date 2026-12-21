import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { analyzeExpression } from "@hashintel/petrinaut-core";

import {
  applySettings,
  expressionExtensions,
  replaceText,
} from "./expression-editor/extensions";
import { iconButtonStyle } from "./expression-editor/icon-button";
import { PromptBar } from "./expression-editor/prompt-bar";
import { errorDelay, resultOf, useSettled } from "./expression-editor/result";
import {
  ResultRow,
  type ExpressionVerdict,
} from "./expression-editor/result-row";
import { contextField, setContext } from "./expression-editor/state";

import type { ExpressionAssistant } from "./assistant";
import type {
  ExpressionDiagnostic,
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

export type { ExpressionVerdict };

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

/**
 * A text as an editor takes it from who wrote it: formatted where it checks
 * against the model and the target the editor holds, and as it was written
 * where it does not.
 */
const writtenIn = (view: EditorView, text: string): string => {
  const { model, target } = view.state.field(contextField);
  const { formatted, lowered } = analyzeExpression(text, model, target);
  return lowered !== null && formatted !== null ? formatted : text;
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
  /** What the model's values are, as the result row words it: "the initial marking". */
  valueContext: string;
  /**
   * What a run says of the constraint, in the caller's words. The row shows
   * it in place of what the text alone gives, while the text checks. Without
   * one, a constraint that reads a run is only checked.
   */
  verdict?: ExpressionVerdict;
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
  valueContext,
  verdict,
  readOnly = false,
  label,
  assistant,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const refocusRef = useRef(false);
  const settledText = useSettled(value, errorDelay);
  const [typingAt, setTypingAt] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [promptRequested, setPromptRequested] = useState(false);
  const rowId = useId();
  const targetKind = target.kind;
  const assists = assistant !== undefined && !readOnly;
  // A field that turns read-only while the request is open shows its text,
  // and the request does not come back when it can be edited again.
  const [assisted, setAssisted] = useState(assists);
  if (assists !== assisted) {
    setAssisted(assists);
    setPromptRequested(false);
  }
  const prompting = assists && promptRequested;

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

  /**
   * Takes the expression the assistant wrote for the text `askedFor`: it
   * replaces the text, as one edit that can be undone, and the field marks
   * it as it marks what is typed. It is refused where the field holds
   * another text by then.
   */
  const applyWritten = (written: string, askedFor: string): boolean => {
    const view = viewRef.current;
    // Compared as documents: the field holds its line breaks as `\n`.
    if (!view || !view.state.doc.eq(view.state.toText(askedFor))) {
      return false;
    }
    const expression = writtenIn(view, written);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: expression },
      selection: { anchor: expression.length },
      userEvent: "input.assist",
    });
    showText();
    return true;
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
            valueContext,
            verdict,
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
