/**
 * Brunch's message composer on assistant-ui's composer: the composer holds the
 * text, and Send and Stop are its own. It reads assistant-ui's state, Brunch's
 * extras and its props alone, under `ConversationRuntimeProvider`.
 */

import { AuiIf, ComposerPrimitive, useAuiState } from "@assistant-ui/react";
import { type ReactNode, type RefObject, useCallback } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useConversationExtras } from "../conversation-runtime";
import { ComposerTextField } from "./composer/text-field";

const actionGlyphStyle = css({
  display: "inline-flex",
  animationName: "[petrinautComposerActionSwap]",
  animationDuration: "[140ms]",
  animationTimingFunction: "[cubic-bezier(0.2, 0.9, 0.3, 1)]",
  "@media (prefers-reduced-motion: reduce)": {
    animationName: "[none]",
  },
});

const actionButtonStyle = css({
  flexShrink: 0,
  width: "[30px]",
  height: "[30px]",
  minWidth: "[30px]",
  borderRadius: "[calc({radii.lg} - {spacing.1})]",
  "&[data-stop=true]": {
    width: "[28px]",
    height: "[28px]",
    minWidth: "[28px]",
    borderRadius: "full",
  },
  // A Stop the server hasn't confirmed yet: still clickable, so a lost
  // request can be asked again.
  "&[data-pending=true]": {
    opacity: "[0.6]",
  },
});

const boxStyle = css({
  display: "flex",
  alignItems: "flex-end",
  gap: "1",
  borderRadius: "lg",
  backgroundColor: "neutral.s10",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  padding: "1",
  transition: "[border-color 150ms ease, box-shadow 150ms ease]",
  _focusWithin: {
    borderColor: "blue.s50",
    boxShadow: "[0 0 0 2px {colors.blue.a10}]",
  },
  "@media (prefers-reduced-motion: reduce)": {
    transition: "[none]",
  },
});

// Without the text field the box is a row of controls, not an input field.
const reviewControlsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});

const actionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  "& > :last-child": { marginLeft: "auto" },
});

const hintStyle = css({
  flex: "1",
  paddingX: "2",
  paddingBottom: "1",
  color: "neutral.s80",
  fontSize: "xs",
  textAlign: "left",
});

/** Marks the controls whose submit the form acts on; any other submitter is a host control's. */
const submitMarker = "data-ai-assistant-submit";

/** What Send does instead of sending the text, while a host takes it over. */
export type ComposerTakeover = {
  readonly onSubmit: () => void;
  /** Whether Send acts though the text is empty. */
  readonly sendable: boolean;
  /** Send's name while it acts; "Send message" when omitted. */
  readonly submitLabel?: string;
};

export type ComposerProps = {
  /** The text field, for the host's focus requests. */
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  /** A host control drawn before the text field. */
  readonly control?: ReactNode;
  /** A status shown beside the actions. */
  readonly hint?: string;
  /** Whether this surface composes messages; false while a review tab shows. */
  readonly textEntry: boolean;
  readonly isOpen: boolean;
  readonly takeover?: ComposerTakeover;
};

const ActionGlyph = ({ glyph }: { glyph: "arrowUp" | "stopFilled" }) => (
  <span className={actionGlyphStyle} key={glyph}>
    <Icon name={glyph} size={glyph === "stopFilled" ? "xs" : "sm"} />
  </span>
);

/**
 * A ref for Send or Stop: when the button goes away holding focus, the text
 * field takes focus, if there is one; focus anywhere else stays where it is.
 */
const useFocusHandOver = (inputRef: RefObject<HTMLTextAreaElement | null>) =>
  // React detaches the ref before it takes the button out of the document,
  // so the cleanup still sees whether the button holds focus. The callback
  // keeps its identity, so a re-render doesn't detach it.
  useCallback(
    (button: HTMLButtonElement | null) => () => {
      if (button?.ownerDocument.activeElement === button) {
        inputRef.current?.focus({ preventScroll: true });
      }
    },
    [inputRef],
  );

/** Stop, while a reply runs; it hands focus to the text field as it goes. */
const StopButton = ({
  inputRef,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) => {
  const pending = useConversationExtras((extras) => extras.stopPending);
  const handOverFocus = useFocusHandOver(inputRef);
  return (
    <ComposerPrimitive.Cancel asChild>
      <Button
        ref={handOverFocus}
        aria-label="Stop AI response"
        aria-busy={pending || undefined}
        className={actionButtonStyle}
        data-stop
        data-pending={pending || undefined}
        prefix={<ActionGlyph glyph="stopFilled" />}
        size="sm"
        tone="brand"
        tooltip="Stop AI response"
        type="button"
        variant="solid"
      />
    </ComposerPrimitive.Cancel>
  );
};

const sendButtonProps = {
  className: actionButtonStyle,
  prefix: <ActionGlyph glyph="arrowUp" />,
  size: "sm",
  tone: "brand",
  variant: "solid",
} as const;

/**
 * The message form: a host control, the text field, and one trailing action
 * that is Stop while a reply runs and Send otherwise. Without `textEntry` (a
 * review tab is showing), it keeps the host control, hint and Stop, and
 * leaves the text field and Send to Chat; the host control stays mounted
 * across the switch.
 */
export const Composer = ({
  inputRef,
  control,
  hint,
  textEntry,
  isOpen,
  takeover,
}: ComposerProps) => {
  const running = useAuiState((state) => state.thread.isRunning);
  const canSend = useAuiState((state) => state.composer.canSend);
  const hasText = useAuiState((state) => state.composer.text.trim().length > 0);
  const takeoverActs =
    takeover !== undefined && !running && (hasText || takeover.sendable);
  // Send goes away when a reply starts, so a click that left it focused
  // hands focus to the text field.
  const handOverFocus = useFocusHandOver(inputRef);

  const send =
    takeover === undefined ? (
      <ComposerPrimitive.Send asChild>
        {/* Send's own click sends, so it doesn't also submit the form. A second
            send would find the text already cleared, so the tests can't tell
            the two types apart. */}
        <Button
          {...sendButtonProps}
          ref={handOverFocus}
          aria-label="Send message"
          data-ai-assistant-submit={canSend || undefined}
          disabled={!canSend}
          tooltip="Send message"
          type="button"
        />
      </ComposerPrimitive.Send>
    ) : (
      <Button
        {...sendButtonProps}
        ref={handOverFocus}
        aria-label={
          takeoverActs
            ? (takeover.submitLabel ?? "Send message")
            : "Send message"
        }
        data-ai-assistant-submit={takeoverActs || undefined}
        disabled={!takeoverActs}
        tooltip={
          takeoverActs
            ? (takeover.submitLabel ?? "Send message")
            : "Send message"
        }
        type="submit"
      />
    );

  return (
    <ComposerPrimitive.Root
      onSubmit={(event) => {
        // Returning without `preventDefault` lets the composer send. A host
        // control that submits the form (a button without a type) never
        // does; Enter's `requestSubmit` has no submitter.
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        if (submitter != null && !submitter.hasAttribute(submitMarker)) {
          event.preventDefault();
          return;
        }
        if (takeover !== undefined) {
          event.preventDefault();
          if (takeoverActs) {
            takeover.onSubmit();
          }
        }
      }}
    >
      <div className={textEntry ? boxStyle : reviewControlsStyle} data-brunch>
        {control}
        {textEntry && (
          <ComposerPrimitive.Input
            asChild
            // Escape keeps the draft, and the field takes focus only when the panel gives it.
            cancelOnEscape={false}
            unstable_focusOnRunStart={false}
            unstable_focusOnScrollToBottom={false}
            unstable_focusOnThreadSwitched={false}
            onKeyDown={(event) => {
              // While a reply runs the input sends nothing on Enter but
              // leaves its default alone, which would add a line to the
              // text. Shift+Enter and an IME confirmation keep theirs.
              if (
                running &&
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              ) {
                event.preventDefault();
              }
            }}
          >
            <ComposerTextField ref={inputRef} isOpen={isOpen} />
          </ComposerPrimitive.Input>
        )}
        {/* The actions row only while it holds a hint or an action, so a
            review tab with neither leaves the footer empty. */}
        <AuiIf
          condition={(state) =>
            Boolean(hint) ||
            (state.thread.isRunning ? state.composer.canCancel : textEntry)
          }
        >
          <div className={actionsStyle} data-brunch>
            {hint && (
              <span className={hintStyle} role="status">
                {hint}
              </span>
            )}
            {/* One trailing action: Stop while a reply runs, Send otherwise. */}
            <AuiIf
              condition={(state) =>
                state.thread.isRunning && state.composer.canCancel
              }
            >
              <StopButton inputRef={inputRef} />
            </AuiIf>
            {textEntry && (
              <AuiIf condition={(state) => !state.thread.isRunning}>
                {send}
              </AuiIf>
            )}
          </div>
        </AuiIf>
      </div>
    </ComposerPrimitive.Root>
  );
};
