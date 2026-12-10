/**
 * The readings offered for one marked quote: an Ark popover anchored to the
 * quote's live text range, whose readings are ordinary buttons. Its trigger is
 * a button for the keyboard, out of sight: the quote's highlight shows where
 * it is. A pointer resting on the quote opens it without moving focus.
 */

import { Popover } from "@ark-ui/react/popover";
import { Portal } from "@ark-ui/react/portal";

import { usePortalContainerRef } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

/** How the popover was opened: by a pointer on the quote, or from its trigger. */
export type ReadingsOpenedBy = "pointer" | "trigger";

const triggerStyle = css({
  position: "absolute",
  width: "[1px]",
  height: "[1px]",
  padding: "0",
  margin: "[-1px]",
  overflow: "hidden",
  clipPath: "[inset(50%)]",
  whiteSpace: "nowrap",
  border: "none",
});

const contentStyle = css({
  zIndex: "popover",
  display: "flex",
  flexDirection: "column",
  gap: "0.5",
  maxWidth: "[280px]",
  padding: "1",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  boxShadow: "lg",
  color: "neutral.fg.body",
  fontSize: "sm",
  outline: "none",
});

const titleStyle = css({
  paddingX: "2",
  paddingTop: "1",
  color: "neutral.fg.muted",
  fontSize: "xs",
});

const readingStyle = css({
  textAlign: "left",
  paddingX: "2",
  paddingY: "1",
  borderRadius: "sm",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.bg.subtle.hover" },
  _focusVisible: {
    outline: "[2px solid {colors.blue.s90}]",
    backgroundColor: "neutral.bg.subtle.hover",
  },
});

export type ReadingsPopoverProps = {
  readonly quote: string;
  readonly readings: readonly string[];
  /** The quote's text in the editor, read for the popover's place each time it moves. */
  readonly range: Range;
  readonly open: boolean;
  readonly openedBy: ReadingsOpenedBy | undefined;
  /** Whether closing gives focus back to the trigger. */
  readonly restoreFocus: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onTriggerFocusChange: (focused: boolean) => void;
  readonly onChoose: (reading: string) => void;
};

export const ReadingsPopover = ({
  quote,
  readings,
  range,
  open,
  openedBy,
  restoreFocus,
  onOpenChange,
  onTriggerFocusChange,
  onChoose,
}: ReadingsPopoverProps) => {
  const portalContainer = usePortalContainerRef();
  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      // A pointer opening leaves focus, and the caret, in the editor.
      initialFocusEl={() => (openedBy === "pointer" ? false : null)}
      restoreFocus={restoreFocus}
      positioning={{
        placement: "top-start",
        getAnchorRect: () => range.getBoundingClientRect(),
      }}
      lazyMount
      unmountOnExit
    >
      <Popover.Trigger
        className={triggerStyle}
        onFocus={() => onTriggerFocusChange(true)}
        onBlur={() => onTriggerFocusChange(false)}
      >
        Readings of “{quote}”
      </Popover.Trigger>
      <Portal container={portalContainer}>
        <Popover.Positioner>
          <Popover.Content className={contentStyle}>
            <Popover.Title className={titleStyle}>
              Readings of “{quote}”
            </Popover.Title>
            {[...new Set(readings)].map((reading) => (
              <button
                key={reading}
                className={readingStyle}
                type="button"
                // A pointer choice leaves focus, and the caret, in the editor.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChoose(reading)}
              >
                {reading}
              </button>
            ))}
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
};
