import type { PointerEvent as ReactPointerEvent } from "react";

/**
 * Follows a pointer press on an element until release, reporting how far the
 * pointer has travelled from the press. The element captures the pointer, so
 * the gesture keeps going when the pointer leaves it, and carries
 * `data-resizing` meanwhile, which pauses layout transitions.
 */
export const trackPointer = (
  event: ReactPointerEvent<HTMLElement>,
  onDelta: (delta: { x: number; y: number }) => void,
) => {
  if (event.button !== 0) {
    return;
  }
  event.preventDefault();
  const element = event.currentTarget;
  const start = { x: event.clientX, y: event.clientY };
  element.setPointerCapture(event.pointerId);
  element.setAttribute("data-resizing", "true");

  const onMove = (moveEvent: PointerEvent) =>
    onDelta({ x: moveEvent.clientX - start.x, y: moveEvent.clientY - start.y });
  const onEnd = () => {
    element.removeEventListener("pointermove", onMove);
    element.removeEventListener("pointerup", onEnd);
    element.removeEventListener("pointercancel", onEnd);
    element.removeAttribute("data-resizing");
  };

  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onEnd);
  element.addEventListener("pointercancel", onEnd);
};
