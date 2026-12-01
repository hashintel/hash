import { useEffect, useRef, useState } from "react";

import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  assistExpression,
  canAssist,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import type { ExpressionAssistant } from "./assistant";

const barStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "[44px]",
  paddingLeft: "2.5",
  paddingRight: "1.5",
  borderRadius: "[8px]",
  borderWidth: "[1px]",
  borderColor: "neutral.a40",
  backgroundColor: "neutral.s00",
  // The sparkles are the one thing in colour: they say whose line this is.
  color: "blue.s100",
  _focusWithin: {
    outlineWidth: "[1px]",
    outlineStyle: "solid",
    outlineColor: "neutral.s80",
    outlineOffset: "[-1px]",
  },
});

const inputStyle = css({
  flex: "1",
  minWidth: "[0]",
  height: "[30px]",
  backgroundColor: "[transparent]",
  fontSize: "sm",
  color: "neutral.s120",
  outline: "none",
  _placeholder: { color: "neutral.s70" },
  _readOnly: { color: "neutral.s80" },
});

const iconButtonStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: "0",
  width: "[28px]",
  height: "[28px]",
  borderRadius: "md",
  color: "neutral.s90",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.a20", color: "neutral.s120" },
  _focusVisible: {
    outlineWidth: "[2px]",
    outlineStyle: "solid",
    outlineColor: "blue.s60",
  },
});

const rowStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  minHeight: "[20px]",
  marginTop: "1.5",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s80",
  '&[data-tone="error"]': { color: "red.s90" },
});

const currentStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: "mono",
  color: "neutral.s100",
});

type Run =
  | { kind: "idle" }
  /** `attempts` expressions were written and did not check, the last for `problem`. */
  | { kind: "writing"; attempts: number; problem: string | null }
  | { kind: "stopped"; message: string };

const placeholderOf = (
  target: ExpressionTarget,
  hasCurrent: boolean,
  fixable: boolean,
): string =>
  fixable
    ? "Say what to change, or press Enter to fix it"
    : hasCurrent
      ? "Say what to change"
      : target.kind === "metric"
        ? "Say what the metric should give"
        : "Say what should hold";

/**
 * The field as a request in words: what is typed here is given to the
 * assistant with the expression the field holds, and the expression it
 * writes is handed back once the check of the editor passes it. Nothing is
 * handed back that does not check.
 */
export const PromptBar: React.FC<{
  assistant: ExpressionAssistant;
  /** The expression the field holds now. */
  current: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
  onWritten: (expression: string) => void;
  onClose: () => void;
}> = ({ assistant, current, model, target, dialect, onWritten, onClose }) => {
  const [request, setRequest] = useState("");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // The keyboard goes to the request when the field turns into one, and a
  // request under way ends with the bar.
  useEffect(() => {
    inputRef.current?.focus();
    return () => controllerRef.current?.abort();
  }, []);

  const hasCurrent = current.trim() !== "";
  const fixable = canAssist("", current, model, target, dialect);
  const writing = run.kind === "writing";
  const askable =
    assistant.ready &&
    !writing &&
    canAssist(request, current, model, target, dialect);

  const stop = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setRun({ kind: "idle" });
    // The button that stopped it becomes the one that closes the request.
    inputRef.current?.focus();
  };

  const ask = async () => {
    if (!assistant.ready || !askable) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setRun({ kind: "writing", attempts: 0, problem: null });
    try {
      const result = await assistExpression({
        request,
        current,
        model,
        target,
        dialect,
        call: assistant.call,
        signal: controller.signal,
        onAttempt: (attempt, attempts) => {
          const [problem] = attempt.diagnostics;
          if (problem && !controller.signal.aborted) {
            setRun({ kind: "writing", attempts, problem: problem.message });
          }
        },
      });
      if (controller.signal.aborted) {
        return;
      }
      if (result.kind === "written") {
        onWritten(result.expression);
        return;
      }
      const last = result.attempts.at(-1)?.diagnostics[0]?.message;
      setRun({
        kind: "stopped",
        message:
          result.kind === "declined"
            ? result.note
            : `No expression passed the check in ${result.attempts.length} attempts.${last ? ` The last one: ${last}` : ""}`,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setRun({
          kind: "stopped",
          message:
            error instanceof Error
              ? error.message
              : "The assistant could not be reached.",
        });
      }
    }
  };

  return (
    <div>
      <div className={barStyle}>
        {writing ? (
          <LoadingSpinner size="xs" />
        ) : (
          <Icon name="sparkles" size="xs" />
        )}
        <input
          ref={inputRef}
          className={inputStyle}
          type="text"
          value={request}
          readOnly={writing}
          aria-label="What the expression should give"
          placeholder={placeholderOf(target, hasCurrent, fixable)}
          onChange={(event) => {
            setRequest(event.target.value);
            if (run.kind === "stopped") {
              setRun({ kind: "idle" });
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void ask();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (writing) {
                stop();
              } else {
                onClose();
              }
            }
          }}
        />
        {writing ? (
          <button
            type="button"
            className={iconButtonStyle}
            aria-label="Stop writing"
            title="Stop writing"
            onClick={stop}
          >
            <Icon name="stopFilled" size="xs" />
          </button>
        ) : (
          <button
            type="button"
            className={iconButtonStyle}
            aria-label="Back to the expression"
            title="Back to the expression (Esc)"
            onClick={onClose}
          >
            <Icon name="close" size="xs" />
          </button>
        )}
      </div>
      {assistant.ready ? null : (
        <div className={rowStyle} role="status">
          {assistant.reason}
        </div>
      )}
      {assistant.ready && run.kind === "stopped" ? (
        <div className={rowStyle} data-tone="error" role="alert">
          {run.message}
        </div>
      ) : null}
      {assistant.ready && run.kind === "writing" ? (
        <div className={rowStyle} role="status">
          {run.problem === null
            ? "Writing…"
            : `Attempt ${run.attempts} did not pass the check: ${run.problem} Writing it again…`}
        </div>
      ) : null}
      {assistant.ready && run.kind === "idle" ? (
        <div className={rowStyle}>
          {hasCurrent ? (
            <>
              <span>Now</span>
              <span className={currentStyle}>{current}</span>
            </>
          ) : (
            "Enter writes it. Esc goes back."
          )}
        </div>
      ) : null}
    </div>
  );
};
