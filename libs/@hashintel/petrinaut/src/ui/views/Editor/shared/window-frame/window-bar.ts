import { createContext, use } from "react";

import type { PointerEvent } from "react";

/**
 * The props that make an element a window's title bar: the window moves by
 * a drag that starts on it.
 */
export type WindowBarProps = {
  readonly "data-window-bar": true;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: () => void;
  readonly onLostPointerCapture: () => void;
};

/** What takes its own press inside a title bar: a control, or what scrolls by the keyboard. */
const controlSelector =
  "button, a, input, select, textarea, [role='tab'], [role='combobox'], [role='slider'], [tabindex]:not([tabindex='-1'])";

/**
 * Whether a press on `target` is on `bar` itself, and so starts a drag of the
 * window. One on a control inside the bar is not, nor is one in a menu that a
 * control opens: React hands the bar the events of the menu's portal.
 */
export const isPressOnBar = (
  target: EventTarget | null,
  bar: Element,
): boolean => {
  if (!(target instanceof Element) || !bar.contains(target)) {
    return false;
  }
  const control = target.closest(controlSelector);
  return control === null || control === bar || !bar.contains(control);
};

export const WindowBarContext = createContext<WindowBarProps | null>(null);

/**
 * The props for the element that is the title bar of the window the caller
 * is in. A window whose content has a header of its own spreads them on
 * that header; any other renders `WindowBar`.
 *
 * ```tsx
 * <header {...useWindowBarProps()}>…</header>
 * ```
 *
 * The window drags from any spot of the bar that is not a control: a
 * button, a link, a field, or an element in the Tab order.
 */
export const useWindowBarProps = (): WindowBarProps => {
  const props = use(WindowBarContext);
  if (props === null) {
    throw new Error("useWindowBarProps is called outside a WindowFrame");
  }
  return props;
};
