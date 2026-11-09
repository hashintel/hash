import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import {
  DockContext,
  type DockActions,
  type DockChrome,
  type DockContextValue,
  type DockSizeLimits,
} from "./dock-context";
import {
  activateView,
  closeWindow,
  concealView,
  type DockLayout,
  type DockSide,
  dockSides,
  dockView,
  findView,
  getDockInsets,
  isDockShown,
  moveView,
  moveWindow,
  raiseWindow,
  reconcileLayout,
  resizeDock,
  revealView,
  setDockOpen,
  setGroupWeights,
} from "./dock-layout";
import { floatingSizeOf, type DockView } from "./dock-view";

const saveDelayMs = 200;

/** Where a view floated from the keyboard or a double click opens. */
const floatOrigin = { x: 96, y: 72 };
const floatStagger = 28;

/** Identifies a catalog by what the layout depends on: its ids and homes. */
const catalogKeyOf = (views: readonly DockView<never>[]) =>
  views.map((view) => `${view.id}@${view.home}`).join("\n");

type ProviderState = {
  readonly layout: DockLayout;
  /** The catalog the layout was last reconciled with. */
  readonly catalogKey: string;
  /** The views that were available on the last render, newline-joined. */
  readonly availableKey: string;
};

/**
 * Applies what changed in the views' availability: a view that became
 * available and asks to be revealed is revealed, and one that went away closes
 * the dock it opened.
 */
const applyAvailability = (
  layout: DockLayout,
  views: readonly DockView<never>[],
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): DockLayout =>
  views.reduce((next, view) => {
    if (!view.revealWhenAvailable) {
      return next;
    }
    if (after.has(view.id) && !before.has(view.id)) {
      return revealView(next, view.id);
    }
    if (!after.has(view.id) && before.has(view.id)) {
      return concealView(next, view.id);
    }
    return next;
  }, layout);

const splitKey = (key: string): ReadonlySet<string> =>
  new Set(key === "" ? [] : key.split("\n"));

/**
 * Holds a dock layout for a catalog of views and provides it, with the
 * actions that rearrange it, to the workspace and to anything that opens or
 * reveals a view.
 */
export const DockProvider = <Context,>({
  views,
  context,
  initialLayout,
  chrome,
  sizeLimits,
  onLayoutChange,
  children,
}: {
  views: readonly DockView<Context>[];
  /** What each view's `isAvailable` reads. */
  context: Context;
  /** The layout to start from. It is reconciled with `views` before use. */
  initialLayout: () => DockLayout;
  chrome: DockChrome;
  sizeLimits: DockSizeLimits;
  /** Receives the layout once it settles after a change, to persist it. */
  onLayoutChange?: (layout: DockLayout) => void;
  children: ReactNode;
}) => {
  const catalog: readonly DockView<never>[] = views;
  const catalogKey = catalogKeyOf(catalog);
  const availableIds = views
    .filter((view) => view.isAvailable?.(context) ?? true)
    .map((view) => view.id);
  const availableKey = availableIds.join("\n");

  const [state, setState] = useState<ProviderState>(() => ({
    layout: reconcileLayout(initialLayout(), catalog),
    catalogKey,
    // Nothing counts as available before the first render, so a view that
    // starts out available is revealed as if it had just appeared.
    availableKey: "",
  }));

  // A catalog edited under React Refresh, or a view gated by the host, keeps
  // the layout: only views the layout does not account for move.
  if (state.catalogKey !== catalogKey || state.availableKey !== availableKey) {
    const reconciled =
      state.catalogKey === catalogKey
        ? state.layout
        : reconcileLayout(state.layout, catalog);
    setState({
      layout: applyAvailability(
        reconciled,
        catalog,
        splitKey(state.availableKey),
        new Set(availableIds),
      ),
      catalogKey,
      availableKey,
    });
  }

  const { layout } = state;

  const persist = useEffectEvent((next: DockLayout) => onLayoutChange?.(next));
  useEffect(() => {
    const timer = setTimeout(() => persist(layout), saveDelayMs);
    return () => clearTimeout(timer);
  }, [layout]);

  const update = (transition: (current: DockLayout) => DockLayout) =>
    setState((current) => {
      const next = transition(current.layout);
      return next === current.layout ? current : { ...current, layout: next };
    });

  const viewMap = new Map(catalog.map((view) => [view.id, view]));
  const homeOf = (viewId: string): DockSide =>
    viewMap.get(viewId)?.home ?? "left";
  const available = new Set(availableIds);
  const isAvailable = (viewId: string) => available.has(viewId);

  const actions: DockActions = {
    moveView: (viewId, target) =>
      update((current) => moveView(current, viewId, target)),
    activateView: (viewId) =>
      update((current) => activateView(current, viewId)),
    revealView: (viewId) => update((current) => revealView(current, viewId)),
    toggleFloating: (viewId) =>
      update((current) => {
        const placement = findView(current, viewId);
        const view = viewMap.get(viewId);
        if (!placement || !view) {
          return current;
        }
        if (placement.kind === "floating") {
          return dockView(current, viewId, view.home);
        }
        const offset = current.floating.length * floatStagger;
        return moveView(current, viewId, {
          kind: "float",
          rect: {
            x: floatOrigin.x + offset,
            y: floatOrigin.y + offset,
            ...floatingSizeOf(view),
          },
        });
      }),
    setDockOpen: (side, open) =>
      update((current) => setDockOpen(current, side, open)),
    toggleDock: (side) =>
      update((current) =>
        setDockOpen(
          current,
          side,
          !isDockShown(current.docks[side], isAvailable),
        ),
      ),
    closeAllDocks: () =>
      update((current) =>
        dockSides.reduce(
          (next, side) => setDockOpen(next, side, false),
          current,
        ),
      ),
    resizeDock: (side, size) =>
      update((current) => resizeDock(current, side, size)),
    setGroupWeights: (side, weights) =>
      update((current) => setGroupWeights(current, side, weights)),
    moveWindow: (windowId, rect) =>
      update((current) => moveWindow(current, windowId, rect)),
    raiseWindow: (windowId) =>
      update((current) => raiseWindow(current, windowId)),
    closeWindow: (windowId) =>
      update((current) => closeWindow(current, windowId, homeOf)),
  };

  const value: DockContextValue = {
    state: {
      layout,
      chrome,
      sizeLimits,
      insets: getDockInsets(layout, isAvailable, chrome.gap),
      viewById: (viewId) => viewMap.get(viewId),
      isAvailable,
      isDockShown: (side) => isDockShown(layout.docks[side], isAvailable),
    },
    actions,
  };

  return <DockContext value={value}>{children}</DockContext>;
};
