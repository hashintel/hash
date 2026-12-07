import {
  type ComponentPropsWithRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

// Caps how tall the field can auto-grow before it starts scrolling
// internally. Kept in sync with `maxHeight` below — the auto-grow effect
// reads this constant directly so the two can't drift.
const textFieldMaxHeight = 160;

const textFieldStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  minHeight: "[30px]",
  maxHeight: `[${textFieldMaxHeight}px]`,
  paddingX: "2",
  paddingY: "[5px]",
  border: "none",
  outline: "none",
  resize: "none",
  overflowY: "auto",
  backgroundColor: "[transparent]",
  color: "neutral.fg.body",
  fontFamily: "[inherit]",
  fontSize: "sm",
  fontWeight: "medium",
  lineHeight: "[1.4]",
  // Animates the height changes driven by the auto-grow effect, so adding a
  // line (Shift+Enter) or wrapping expands the box smoothly.
  transition: "[height 120ms ease]",
  "@media (prefers-reduced-motion: reduce)": {
    transition: "[none]",
  },
  _placeholder: {
    color: "neutral.s70",
  },
});

export type ComposerTextFieldProps = Omit<
  ComponentPropsWithRef<"textarea">,
  "value"
> & {
  /** The composer's text; the composer's input supplies it. */
  value?: string;
  /** Re-measures when the panel opens, since a closed panel measures nothing. */
  isOpen: boolean;
};

/**
 * The message field: an auto-growing textarea. `ComposerPrimitive.Input`
 * drives it through `asChild`, giving it the composer's text and handlers;
 * it holds no text of its own.
 */
export const ComposerTextField = ({
  ref,
  value = "",
  isOpen,
  ...props
}: ComposerTextFieldProps) => {
  const element = useRef<HTMLTextAreaElement>(null);
  // Hands the composer's input, and the host's ref through it, this textarea.
  useImperativeHandle(ref, () => element.current as HTMLTextAreaElement, []);

  // Auto-grow the field to fit its content (up to `textFieldMaxHeight`,
  // after which it scrolls internally). Resetting to `auto` before measuring
  // `scrollHeight` lets the box shrink again when text is removed; both writes
  // happen synchronously so the browser only paints the final height and the
  // CSS `height` transition animates the change. `scrollHeight` is a rounded
  // integer, so the height it yields can land a fraction of a pixel under the
  // real content and raise a scrollbar on a box that visibly fits; scrolling
  // is therefore only allowed once the content genuinely passes the cap.
  useEffect(() => {
    const textarea = element.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "auto";
    const contentHeight = textarea.scrollHeight;
    textarea.style.height = `${Math.min(contentHeight, textFieldMaxHeight)}px`;
    textarea.style.overflowY =
      contentHeight > textFieldMaxHeight ? "auto" : "hidden";
  }, [value, isOpen]);

  return (
    <textarea
      {...props}
      ref={element}
      // The plugin panel focuses this when the user opens it.
      data-autofocus
      className={textFieldStyle}
      rows={1}
      value={value}
      placeholder="Continue iterating..."
      aria-label="Message AI assistant"
    />
  );
};
