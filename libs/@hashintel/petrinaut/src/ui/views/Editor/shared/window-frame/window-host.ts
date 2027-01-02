import { createContext, use } from "react";

/** A width and a height, in pixels. */
export type WindowSize = { readonly width: number; readonly height: number };

/**
 * What the layer of windows gives one window: how it opens, and how it
 * closes and comes to the front. The frame and the content read it, so
 * neither knows which window it is.
 */
export type WindowHost = {
  /** The size the window opens at. */
  readonly size: WindowSize;
  /** The smallest a resize makes it. */
  readonly minSize: WindowSize;
  /**
   * How many steps it opens from the first place, each down and to the
   * left. No two open windows have the same, so none opens over another.
   */
  readonly openingStep: number;
  /**
   * Its key in the list of open windows: the place it came out of is marked
   * with it, and the frame flies out of that place and back into it.
   */
  readonly windowKey: string;
  /** Whether the keyboard focus moves into the window as it opens. */
  readonly takesFocus: boolean;
  /** The live region that says a window opened, for one that takes no focus. */
  readonly announcer: Element | null;
  /** True once it closed, while it is kept for its way back. */
  readonly leaving: boolean;
  readonly close: () => void;
  readonly bringToFront: () => void;
};

export const WindowHostContext = createContext<WindowHost | null>(null);

export const useWindowHost = (): WindowHost => {
  const host = use(WindowHostContext);
  if (host === null) {
    throw new Error("A window's frame and content render inside EditorWindows");
  }
  return host;
};

/**
 * The window the caller is in.
 *
 * ```tsx
 * const { close } = useWindow();
 * ```
 */
export const useWindow = (): Pick<WindowHost, "close"> => {
  const { close } = useWindowHost();
  return { close };
};
