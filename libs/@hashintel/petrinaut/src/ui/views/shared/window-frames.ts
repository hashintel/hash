import { createContext } from "react";

import type { Rect } from "@hashintel/petrinaut-core";

/** The windows open over one editor, for what has to keep clear of them. */
export interface WindowFrames {
  /** Records the frame of an open window, until the returned function is called. */
  readonly register: (frame: HTMLElement) => () => void;
  /** Where each window is on the page. */
  readonly boxes: () => readonly Rect[];
  /** Whether `node` is in one of the windows. */
  readonly contains: (node: Node) => boolean;
  /**
   * Calls `listener` when a window opens or closes, until the returned
   * function is called. A window that moves tells nobody.
   */
  readonly subscribe: (listener: () => void) => () => void;
}

/** The box a window has at rest: its flight is a transform, which `offset…` leaves out. */
const boxOf = (frame: HTMLElement): Rect => {
  const parent = frame.offsetParent?.getBoundingClientRect();

  return {
    x: (parent?.x ?? 0) + frame.offsetLeft,
    y: (parent?.y ?? 0) + frame.offsetTop,
    width: frame.offsetWidth,
    height: frame.offsetHeight,
  };
};

export const createWindowFrames = (): WindowFrames => {
  const frames = new Set<HTMLElement>();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    register: (frame) => {
      frames.add(frame);
      tell();

      return () => {
        frames.delete(frame);
        tell();
      };
    },
    boxes: () => [...frames].map(boxOf),
    contains: (node) => [...frames].some((frame) => frame.contains(node)),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** The windows of the editor around a component. Outside one, there are none. */
export const WindowFramesContext = createContext<WindowFrames>({
  register: () => () => {},
  boxes: () => [],
  contains: () => false,
  subscribe: () => () => {},
});
