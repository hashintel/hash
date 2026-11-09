import { createContext, use } from "react";

import type {
  DockDropTarget,
  DockInsets,
  DockLayout,
  DockSide,
} from "./dock-layout";
import type { DockView } from "./dock-view";
import type { Rect } from "@hashintel/petrinaut-core";

/** The space around and between panels, and how round their corners are. */
export type DockChrome = {
  /** Between panels, and between a panel and the workspace edge. */
  readonly gap: number;
  /** Corner radius of a panel. Zero draws panels flush, as one surface. */
  readonly radius: number;
};

export const flushChrome: DockChrome = { gap: 0, radius: 0 };

/** How small and how large each dock may be resized. */
export type DockSizeLimits = Readonly<
  Record<DockSide, { readonly min: number; readonly max: number }>
>;

export type DockState = {
  readonly layout: DockLayout;
  readonly chrome: DockChrome;
  readonly sizeLimits: DockSizeLimits;
  /** How far the shown docks reach into the workspace. */
  readonly insets: DockInsets;
  readonly viewById: (viewId: string) => DockView<never> | undefined;
  /** Whether a view has anything to show right now. */
  readonly isAvailable: (viewId: string) => boolean;
  /** Whether a dock is open and has an available view in it. */
  readonly isDockShown: (side: DockSide) => boolean;
};

export type DockActions = {
  readonly moveView: (viewId: string, target: DockDropTarget) => void;
  readonly activateView: (viewId: string) => void;
  /** Shows a view: its tab, its dock or its window comes to the front. */
  readonly revealView: (viewId: string) => void;
  /** Floats a docked view, or docks a floating one back home. */
  readonly toggleFloating: (viewId: string) => void;
  readonly setDockOpen: (side: DockSide, open: boolean) => void;
  readonly toggleDock: (side: DockSide) => void;
  /** Closes every dock, leaving the workspace to what is behind them. */
  readonly closeAllDocks: () => void;
  readonly resizeDock: (side: DockSide, size: number) => void;
  readonly setGroupWeights: (
    side: DockSide,
    weights: Readonly<Record<string, number>>,
  ) => void;
  readonly moveWindow: (windowId: string, rect: Rect) => void;
  readonly raiseWindow: (windowId: string) => void;
  /** Docks a window's views back to their home docks. */
  readonly closeWindow: (windowId: string) => void;
};

export type DockContextValue = {
  readonly state: DockState;
  readonly actions: DockActions;
};

const noop = () => {};

const emptyLayout: DockLayout = {
  docks: {
    left: { size: 0, open: false, openedFor: null, groups: [] },
    right: { size: 0, open: false, openedFor: null, groups: [] },
    bottom: { size: 0, open: false, openedFor: null, groups: [] },
  },
  floating: [],
  nextId: 0,
};

/** Outside a provider there is no dock: nothing is placed and nothing shows. */
export const noDockContextValue: DockContextValue = {
  state: {
    layout: emptyLayout,
    chrome: flushChrome,
    sizeLimits: {
      left: { min: 0, max: 0 },
      right: { min: 0, max: 0 },
      bottom: { min: 0, max: 0 },
    },
    insets: { left: 0, right: 0, bottom: 0 },
    viewById: () => undefined,
    isAvailable: () => false,
    isDockShown: () => false,
  },
  actions: {
    moveView: noop,
    activateView: noop,
    revealView: noop,
    toggleFloating: noop,
    setDockOpen: noop,
    toggleDock: noop,
    closeAllDocks: noop,
    resizeDock: noop,
    setGroupWeights: noop,
    moveWindow: noop,
    raiseWindow: noop,
    closeWindow: noop,
  },
};

export const DockContext = createContext<DockContextValue>(noDockContextValue);

export const useDock = (): DockContextValue => use(DockContext);
