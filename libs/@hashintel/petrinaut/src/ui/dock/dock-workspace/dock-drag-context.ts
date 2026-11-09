import { createContext, use, type PointerEvent } from "react";

export type DockDragContextValue = {
  /** Starts tracking a press on a tab, which becomes a drag once it moves. */
  readonly beginTabDrag: (
    viewId: string,
    title: string,
    event: PointerEvent<HTMLElement>,
  ) => void;
  /** The view being dragged, if any. */
  readonly draggingViewId: string | null;
};

export const DockDragContext = createContext<DockDragContextValue>({
  beginTabDrag: () => {},
  draggingViewId: null,
});

export const useDockDrag = () => use(DockDragContext);
