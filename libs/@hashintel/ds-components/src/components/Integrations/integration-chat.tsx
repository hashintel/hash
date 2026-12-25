import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { Button } from "../Button/button";
import { Popover } from "../Popover/popover";
import { TextArea } from "../TextArea/text-area";
import { styles } from "./integration-chat.recipe";

export type IntegrationChatMessage = {
  /** Identifies the message. */
  id: string;
  /** Who wrote the message: the person using the window, or the assistant that answers them. */
  role: "user" | "assistant";
  /** The words of the message. Line breaks in it are kept. */
  text: string;
};

export type IntegrationChatProps = {
  /** The element the window is positioned relative to, such as the button that opens it. */
  triggerRef: React.Ref<Element>;
  /** The messages so far, oldest first. */
  messages: IntegrationChatMessage[];
  /** Whether a reply is on its way. A placeholder stands where it will be, and nothing can be sent until it arrives. */
  pending?: boolean;
  /** Requests offered as buttons while there are no messages. Clicking one sends it. */
  suggestions?: string[];
  /** Called with the text of a message when it is sent, trimmed of the space around it. */
  onSend: (text: string) => void;
  /** Called when the window is closed, by its close button or the Escape key. */
  onClose: () => void;
};

// The body of the popover is what scrolls, and the log is its child.
const scrollerOf = (log: HTMLElement | null) => log?.parentElement ?? null;

const scrollToEnd = (log: HTMLElement | null) => {
  const scroller = scrollerOf(log);

  if (scroller) {
    scroller.scrollTop = scroller.scrollHeight;
  }
};

/**
 * A chat window that opens beside a button, for asking an assistant to change
 * an integration. It shows the conversation and takes the next message. What
 * is done with a message, and where the replies come from, is up to the caller.
 *
 * The window stays open while the page behind it is used, so that the
 * integration can be read while writing about it.
 */
export const IntegrationChat = ({
  triggerRef,
  messages,
  pending = false,
  suggestions = [],
  onSend,
  onClose,
}: IntegrationChatProps) => {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  // Whether the conversation is scrolled to its end, as it is until the user
  // scrolls back through it.
  const atEndRef = useRef(true);
  const classes = styles();

  const text = draft.trim();
  const canSend = text.length > 0 && !pending;
  const started = messages.length > 0 || pending;

  const send = () => {
    if (canSend) {
      onSend(text);
      setDraft("");
    }
  };

  // The latest message is in view when the window opens, and as each arrives.
  const attachLog = useCallback((log: HTMLDivElement | null) => {
    const scroller = scrollerOf(log);

    logRef.current = log;

    if (!scroller) {
      return undefined;
    }

    const noteScroll = () => {
      atEndRef.current =
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
    };

    scrollToEnd(log);
    scroller.addEventListener("scroll", noteScroll, { passive: true });

    return () => scroller.removeEventListener("scroll", noteScroll);
  }, []);

  useLayoutEffect(() => {
    scrollToEnd(logRef.current);
  }, [messages, pending]);

  // A draft that grows takes room from the conversation, which stays at its
  // end unless the user has scrolled back through it.
  useLayoutEffect(() => {
    if (atEndRef.current) {
      scrollToEnd(logRef.current);
    }
  }, [draft]);

  return (
    <Popover
      triggerRef={triggerRef}
      position="bottom-end"
      closeOnInteractOutside={false}
      initialFocusRef={inputRef}
      onClose={onClose}
    >
      <Popover.Container className={classes.window}>
        <Popover.Header title="Edit with AI" />
        <Popover.Body>
          {!started && (
            <>
              <p className={classes.intro}>
                Describe a change to this integration, such as mapping a field
                to a different property.
              </p>
              {suggestions.length > 0 && (
                <ul className={classes.suggestions} aria-label="Suggestions">
                  {suggestions.map((suggestion) => (
                    <li key={suggestion}>
                      <Button
                        variant="subtle"
                        size="sm"
                        onClick={() => onSend(suggestion)}
                      >
                        {suggestion}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div ref={attachLog} role="log" aria-label="Conversation">
            {started && (
              <ol className={classes.log}>
                {messages.map((message) => (
                  <li
                    key={message.id}
                    className={classes.message}
                    data-role={message.role}
                  >
                    <span className={classes.author}>
                      {message.role === "user" ? "You: " : "Assistant: "}
                    </span>
                    {message.text}
                  </li>
                ))}
                {pending && (
                  <li className={classes.pending} data-part="pending">
                    <span className={classes.author}>Writing a reply</span>
                    <span className={classes.dot} aria-hidden="true" />
                    <span className={classes.dot} aria-hidden="true" />
                    <span className={classes.dot} aria-hidden="true" />
                  </li>
                )}
              </ol>
            )}
          </div>
        </Popover.Body>
        <Popover.Footer>
          <form
            className={classes.composer}
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <div className={classes.input}>
              <TextArea
                inputRef={inputRef}
                aria-label="Message"
                placeholder="Describe a change"
                rows={1}
                autoResize
                value={draft}
                onChange={setDraft}
                // Enter sends, and Shift+Enter starts a new line.
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    send();
                  }
                }}
              />
            </div>
            <Button
              type="submit"
              variant="solid"
              tone="brand"
              iconName="arrowUp"
              aria-label="Send"
              tooltip="Send"
              disabled={!canSend}
            />
          </form>
        </Popover.Footer>
      </Popover.Container>
    </Popover>
  );
};

// Stable name for the docs Stage code serializer under minification
IntegrationChat.displayName = "IntegrationChat";
