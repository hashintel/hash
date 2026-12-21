import { useEffect, useRef, useState } from "react";

import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  assistInstructions,
  canAssist,
  expressionProblems,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { expressionLanguageId, type ExpressionAssistant } from "../assistant";
import { iconButtonStyle } from "./icon-button";
import { Row } from "./result-row";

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

const currentStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: "mono",
  color: "neutral.s100",
});

/** What the row says of an expression the field did not take. */
const outdated = "The text changed while the assistant was writing. Ask again.";

/** What an empty request asks for. */
const fixRequest =
  "Fix the expression so that it checks. Keep what it computes.";

type RequestState =
  | { kind: "idle" }
  /** `attempts` expressions were written and did not check, the last for `problem`. */
  | { kind: "writing"; attempts: number; problem: string | null }
  | { kind: "stopped"; message: string };

/** What the empty request asks for, by what the field holds. */
const placeholderOf = (
  target: ExpressionTarget,
  hasCurrent: boolean,
  fixable: boolean,
): string => {
  if (fixable) {
    return "Say what to change, or press Enter to fix it";
  }
  if (hasCurrent) {
    return "Say what to change";
  }
  return target.kind === "metric"
    ? "Say what the metric should give"
    : "Say what should hold";
};

/** The row under the request: how the request is going, or the expression held now. */
const StatusRow: React.FC<{
  state: RequestState;
  current: string;
}> = ({ state, current }) => {
  switch (state.kind) {
    case "stopped":
      return (
        <Row tone="error" role="alert">
          {state.message}
        </Row>
      );
    case "writing":
      return (
        <Row role="status">
          {state.problem === null
            ? "Writing…"
            : `Attempt ${state.attempts} did not pass the check: ${state.problem} Writing it again…`}
        </Row>
      );
    case "idle":
      return (
        <Row>
          {current.trim() === "" ? (
            "Enter writes it. Esc goes back."
          ) : (
            <>
              <span>Now</span>
              <span className={currentStyle}>{current}</span>
            </>
          )}
        </Row>
      );
  }
};

/**
 * The field as a request in words: what is typed here is given to the
 * assistant with the expression the field holds and the check of the field,
 * and the expression it writes is handed back, whether it checks or not:
 * the field marks it as it marks what is typed.
 */
export const PromptBar: React.FC<{
  assistant: ExpressionAssistant;
  /** The expression the field holds now. */
  current: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  /**
   * Hands the field the expression written for the text `askedFor`. False
   * where the field does not take it: its text changed while the expression
   * was being written.
   */
  onWritten: (expression: string, askedFor: string) => boolean;
  onClose: () => void;
}> = ({ assistant, current, model, target, onWritten, onClose }) => {
  const [request, setRequest] = useState("");
  const [requestState, setRequestState] = useState<RequestState>({
    kind: "idle",
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // The keyboard goes to the request when the field turns into one, and a
  // request under way ends with the bar.
  useEffect(() => {
    inputRef.current?.focus();
    return () => controllerRef.current?.abort();
  }, []);

  const hasCurrent = current.trim() !== "";
  const fixable = canAssist("", current, model, target);
  const writing = requestState.kind === "writing";
  const askable = !writing && canAssist(request, current, model, target);

  const stop = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setRequestState({ kind: "idle" });
    // The stop button gives way to the close button: the keyboard goes back
    // to the request rather than to nothing.
    inputRef.current?.focus();
  };

  const ask = async () => {
    if (!askable) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setRequestState({ kind: "writing", attempts: 0, problem: null });
    // The expressions the assistant wrote that did not pass its check of them.
    const failed = new Set<string>();
    try {
      const reply = await assistant.edit({
        instruction: request.trim() === "" ? fixRequest : request.trim(),
        text: current,
        // The field asks for the whole expression: its check judges nothing less.
        selection: null,
        target: { language: expressionLanguageId, label: assistant.label },
        guidance: assistInstructions(model, target),
        check: (written) => {
          const problems = expressionProblems(written, model, target);
          const [problem] = problems;
          // The expression the field holds is not one the assistant wrote.
          if (
            written !== current &&
            problem !== undefined &&
            !controller.signal.aborted
          ) {
            failed.add(written);
            setRequestState({
              kind: "writing",
              attempts: failed.size,
              problem,
            });
          }
          return Promise.resolve(problems);
        },
        signal: controller.signal,
      });
      // A request that was stopped writes nothing, whenever it is answered.
      if (controller.signal.aborted) {
        return;
      }
      if (reply.kind === "declined") {
        setRequestState({ kind: "stopped", message: reply.note });
        return;
      }
      // The request was sent with the text of one render, and the field may
      // hold another by the time it is answered.
      if (!onWritten(reply.text.trim(), current)) {
        setRequestState({ kind: "stopped", message: outdated });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setRequestState({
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
            if (requestState.kind === "stopped") {
              setRequestState({ kind: "idle" });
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
      <StatusRow state={requestState} current={current} />
    </div>
  );
};
