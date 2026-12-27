import { useEffect, useRef, useState } from "react";

import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { Row } from "./field-row";
import { iconButtonStyle } from "./icon-button";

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

type RequestState =
  | { kind: "idle" }
  /** `attempts` texts were written and did not check, the last for `problem`. */
  | { kind: "writing"; attempts: number; problem: string | null }
  | { kind: "stopped"; message: string };

/** One request, as the line hands it to what asks the assistant. */
export type AssistantAsking = {
  /** The words typed in the line. */
  request: string;
  /** Aborted where the request is stopped, or the line goes away. */
  signal: AbortSignal;
  /**
   * Told of each check of a text the assistant wrote: the text, and what
   * the check said of it. The row counts the texts that did not pass.
   */
  onChecked: (text: string, problems: readonly string[]) => void;
};

/**
 * A request in words for the assistant, over an input whose text it writes:
 * a line to type the request in, and a row under it that says how the
 * request is going. The line knows nothing of what is asked: `ask` does the
 * asking, and puts the text written in the input.
 */
export const AssistantRequest: React.FC<{
  /** What the line asks for, for a screen reader. */
  label: string;
  placeholder: string;
  /** Whether `request` can be asked as things stand. An empty one can, where there is something to fix. */
  askable: (request: string) => boolean;
  /**
   * Asks. Gives null where the input took the text written, and what the
   * row says where it took none. A throw is shown by its message.
   */
  ask: (asking: AssistantAsking) => Promise<string | null>;
  /** What the row says while nothing is asked. */
  idle: React.ReactNode;
  /** What the button that takes the line away is called: "Back to the code". */
  closeLabel: string;
  onClose: () => void;
}> = ({ label, placeholder, askable, ask, idle, closeLabel, onClose }) => {
  const [request, setRequest] = useState("");
  const [state, setState] = useState<RequestState>({ kind: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // The keyboard goes to the request when the line appears, and a request
  // under way ends with the line.
  useEffect(() => {
    inputRef.current?.focus();
    return () => controllerRef.current?.abort();
  }, []);

  const writing = state.kind === "writing";

  const stop = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState({ kind: "idle" });
    // The stop button gives way to the close button: the keyboard goes back
    // to the request rather than to nothing.
    inputRef.current?.focus();
  };

  const send = async () => {
    if (writing || !askable(request)) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "writing", attempts: 0, problem: null });
    // The texts the assistant wrote that did not pass its check of them.
    const failed = new Set<string>();
    try {
      const message = await ask({
        request,
        signal: controller.signal,
        onChecked: (text, problems) => {
          const [problem] = problems;
          if (problem === undefined || controller.signal.aborted) {
            return;
          }
          failed.add(text);
          setState({ kind: "writing", attempts: failed.size, problem });
        },
      });
      if (message !== null && !controller.signal.aborted) {
        setState({ kind: "stopped", message });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({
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
          aria-label={label}
          placeholder={placeholder}
          onChange={(event) => {
            setRequest(event.target.value);
            if (state.kind === "stopped") {
              setState({ kind: "idle" });
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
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
            aria-label={closeLabel}
            title={`${closeLabel} (Esc)`}
            onClick={onClose}
          >
            <Icon name="close" size="xs" />
          </button>
        )}
      </div>
      {state.kind === "stopped" ? (
        <Row tone="error" role="alert">
          {state.message}
        </Row>
      ) : state.kind === "writing" ? (
        <Row role="status">
          {state.problem === null
            ? "Writing…"
            : `Attempt ${state.attempts} did not pass the check: ${state.problem} Writing it again…`}
        </Row>
      ) : (
        <Row>{idle}</Row>
      )}
    </div>
  );
};
