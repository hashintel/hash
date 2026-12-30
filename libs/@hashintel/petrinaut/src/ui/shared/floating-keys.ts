import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const pressedInFloating = new WeakSet<Event>();

/**
 * Marks a key press as one in what floats over the editor: a window, or the
 * card of a tour. The floating element calls it as the event comes down to its
 * content. React hands it the events of what the content portals too, such as
 * a chart's popover, which stands elsewhere in the document.
 */
export const markFloatingKey = ({
  nativeEvent,
}: ReactKeyboardEvent<HTMLElement>) => {
  pressedInFloating.add(nativeEvent);
};

/** Whether a key was pressed in what floats over the editor, or in what that opened. */
export const isFloatingKey = (event: Event): boolean =>
  pressedInFloating.has(event);
