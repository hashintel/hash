import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const pressedInWindow = new WeakSet<Event>();

/**
 * Marks a key press as one in a window. The frame calls it as the event
 * comes down to its content. React hands the frame the events of what the
 * content portals too, such as a chart's popover, which stands elsewhere in
 * the document.
 */
export const markWindowKey = ({
  nativeEvent,
}: ReactKeyboardEvent<HTMLElement>) => {
  pressedInWindow.add(nativeEvent);
};

/** Whether a key was pressed in a window, or in what one opened. */
export const isWindowKey = (event: Event): boolean =>
  pressedInWindow.has(event);
