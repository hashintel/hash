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
 * Whether part of the box shows: inside the browser's window, and inside
 * every ancestor of the element that clips what overflows it, as a drawer
 * that scrolls does. A box with no size shows nothing.
 */
const isInView = (element: Element, box: DOMRect): boolean => {
  const view = element.ownerDocument.defaultView;
  let left = Math.max(box.left, 0);
  let top = Math.max(box.top, 0);
  let right = Math.min(box.right, view?.innerWidth ?? Infinity);
  let bottom = Math.min(box.bottom, view?.innerHeight ?? Infinity);
  for (
    let ancestor = element.parentElement;
    ancestor !== null;
    ancestor = ancestor.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(ancestor);
    const clipsAcross = overflowX !== "" && overflowX !== "visible";
    const clipsDown = overflowY !== "" && overflowY !== "visible";
    if (clipsAcross || clipsDown) {
      const clip = ancestor.getBoundingClientRect();
      if (clipsAcross) {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (clipsDown) {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
    }
  }
  return right > left && bottom > top;
};

/**
 * Where the place the window of this key came out of is on screen, if it
 * is in view: the box of the first marked element that shows at least in
 * part, in the editor the window's frame is in. One that is scrolled out of
 * its drawer is not in view, though it has a box.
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
      if (isInView(element, box)) {
        return box;
      }
    }
  }
  return null;
};
