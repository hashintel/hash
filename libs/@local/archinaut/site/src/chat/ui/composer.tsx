/**
 * Where a question is written and sent: Enter sends, Shift+Enter breaks
 * the line, and while a turn runs the button stops it. The model and
 * effort pickers sit under it, passed in as children.
 */

import { useState, type ReactNode } from "react";

export const Composer = ({
  running,
  disabled,
  onSend,
  onStop,
  children,
}: {
  running: boolean;
  /** True when no question can go out, such as a model without its key. */
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  children?: ReactNode;
}) => {
  const [text, setText] = useState("");
  const canSend = !running && !disabled && text.trim() !== "";
  const submit = (): void => {
    if (canSend) {
      onSend(text.trim());
      setText("");
    }
  };
  return (
    <form
      className="pnd-chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        aria-label="Ask about the architecture"
        placeholder="Ask about the architecture…"
        rows={2}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="pnd-chat-composer-bar">
        {children}
        {running ? (
          <button type="button" className="pnd-chat-button" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button
            type="submit"
            className="pnd-chat-button"
            data-variant="primary"
            disabled={!canSend}
          >
            Send
          </button>
        )}
      </div>
    </form>
  );
};
