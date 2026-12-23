const originAttribute = "data-window-origin";

/**
 * Marks an element as the place a window came out of: what shows the same
 * thing while no window does, and a placeholder while one does. The window
 * flies out of it when it opens and back into it when it closes.
 *
 * ```tsx
 * <div {...windowOrigin(windowKey(entry))} />
 * ```
 */
export const windowOrigin = (
  key: string,
): { readonly "data-window-origin": string } => ({ [originAttribute]: key });

/**
 * Where the place the window of this key came out of is on screen, if it
 * is in view: the first marked element with a size, in the editor the
 * window's frame is in.
 */
export const findWindowOrigin = (
  frame: Element,
  key: string,
): DOMRect | null => {
  const editor =
    frame.closest("[data-editor-windows]")?.parentElement ??
    frame.ownerDocument;
  for (const element of editor.querySelectorAll(`[${originAttribute}]`)) {
    if (element.getAttribute(originAttribute) === key) {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        return box;
      }
    }
  }
  return null;
};
