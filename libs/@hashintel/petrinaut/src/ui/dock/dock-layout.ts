/**
 * The dock layout as plain data, and the pure transitions that rearrange it.
 *
 * Views live in tab groups. A group is either docked along one side of the
 * workspace, stacked with the other groups of that side, or alone in a
 * floating window. Every transition returns a new layout and never mutates the
 * one it was given, so the React adapter can hold the layout in state and the
 * transitions can be tested without a DOM.
 */

import type { Rect } from "@hashintel/petrinaut-core";

export const dockSides = ["left", "right", "bottom"] as const;

export type DockSide = (typeof dockSides)[number];

/** A stack of views shown as tabs, one at a time. */
export type DockGroup = {
  readonly id: string;
  readonly viewIds: readonly string[];
  /**
   * The tab the user last chose. While that view is unavailable the group
   * shows its first available view instead, and returns to this one when it
   * comes back.
   */
  readonly activeViewId: string;
  /** Share of the dock's length, relative to the other groups in the dock. */
  readonly weight: number;
};

export type DockArea = {
  /** Width of a side dock or height of the bottom dock, in CSS pixels. */
  readonly size: number;
  readonly open: boolean;
  /**
   * The view whose reveal opened this dock. The dock closes again once that
   * view goes away, so a selection or a search can borrow a closed dock
   * without leaving it open behind them.
   */
  readonly openedFor: string | null;
  readonly groups: readonly DockGroup[];
};

export type FloatingWindow = {
  readonly id: string;
  /** Relative to the workspace, in CSS pixels. */
  readonly rect: Rect;
  readonly group: DockGroup;
};

export type DockLayout = {
  readonly docks: Readonly<Record<DockSide, DockArea>>;
  /** Back to front. */
  readonly floating: readonly FloatingWindow[];
  /** The next number to mint a group or window id from. */
  readonly nextId: number;
};

/** Where a view lives in a layout. */
export type ViewPlacement =
  | {
      readonly kind: "docked";
      readonly side: DockSide;
      readonly group: DockGroup;
    }
  | {
      readonly kind: "floating";
      readonly window: FloatingWindow;
      readonly group: DockGroup;
    };

/** Where a dragged view lands. */
export type DockDropTarget =
  /** Join an existing tab group, docked or floating, at a tab index. */
  | { readonly kind: "group"; readonly groupId: string; readonly index: number }
  /** Start a new group beside a docked group, in the same dock. */
  | {
      readonly kind: "split";
      readonly groupId: string;
      readonly edge: "before" | "after";
    }
  /** Start a new group at the end of a dock. */
  | { readonly kind: "dock"; readonly side: DockSide }
  /** Start a floating window. */
  | { readonly kind: "float"; readonly rect: Rect };

export const createDockGroup = (
  id: string,
  viewIds: readonly string[],
  weight = 1,
): DockGroup => ({
  id,
  viewIds,
  activeViewId: viewIds[0] ?? "",
  weight,
});

const mintId = (layout: DockLayout, prefix: string) => ({
  id: `${prefix}${layout.nextId}`,
  layout: { ...layout, nextId: layout.nextId + 1 },
});

export const findView = (
  layout: DockLayout,
  viewId: string,
): ViewPlacement | null => {
  for (const side of dockSides) {
    const group = layout.docks[side].groups.find((candidate) =>
      candidate.viewIds.includes(viewId),
    );
    if (group) {
      return { kind: "docked", side, group };
    }
  }
  const window = layout.floating.find((candidate) =>
    candidate.group.viewIds.includes(viewId),
  );
  return window ? { kind: "floating", window, group: window.group } : null;
};

export const findGroup = (
  layout: DockLayout,
  groupId: string,
): ViewPlacement | null => {
  for (const side of dockSides) {
    const group = layout.docks[side].groups.find(
      (candidate) => candidate.id === groupId,
    );
    if (group) {
      return { kind: "docked", side, group };
    }
  }
  const window = layout.floating.find(
    (candidate) => candidate.group.id === groupId,
  );
  return window ? { kind: "floating", window, group: window.group } : null;
};

/** Every view the layout places, in no particular order. */
export const placedViewIds = (layout: DockLayout): string[] => [
  ...dockSides.flatMap((side) =>
    layout.docks[side].groups.flatMap((group) => group.viewIds),
  ),
  ...layout.floating.flatMap((window) => window.group.viewIds),
];

const mapGroups = (
  layout: DockLayout,
  update: (group: DockGroup) => DockGroup,
): DockLayout => ({
  ...layout,
  docks: {
    left: {
      ...layout.docks.left,
      groups: layout.docks.left.groups.map(update),
    },
    right: {
      ...layout.docks.right,
      groups: layout.docks.right.groups.map(update),
    },
    bottom: {
      ...layout.docks.bottom,
      groups: layout.docks.bottom.groups.map(update),
    },
  },
  floating: layout.floating.map((window) => ({
    ...window,
    group: update(window.group),
  })),
});

const updateDock = (
  layout: DockLayout,
  side: DockSide,
  update: (dock: DockArea) => DockArea,
): DockLayout => ({
  ...layout,
  docks: { ...layout.docks, [side]: update(layout.docks[side]) },
});

/** Removes a view from its group, dropping the group or window it empties. */
export const detachView = (layout: DockLayout, viewId: string): DockLayout => {
  const withoutView = (group: DockGroup): DockGroup => {
    const index = group.viewIds.indexOf(viewId);
    if (index === -1) {
      return group;
    }
    const viewIds = group.viewIds.filter((id) => id !== viewId);
    return {
      ...group,
      viewIds,
      activeViewId:
        group.activeViewId === viewId
          ? (viewIds[Math.min(index, viewIds.length - 1)] ?? "")
          : group.activeViewId,
    };
  };
  const detached = mapGroups(layout, withoutView);
  return {
    ...detached,
    docks: {
      left: {
        ...detached.docks.left,
        groups: detached.docks.left.groups.filter(
          (group) => group.viewIds.length > 0,
        ),
      },
      right: {
        ...detached.docks.right,
        groups: detached.docks.right.groups.filter(
          (group) => group.viewIds.length > 0,
        ),
      },
      bottom: {
        ...detached.docks.bottom,
        groups: detached.docks.bottom.groups.filter(
          (group) => group.viewIds.length > 0,
        ),
      },
    },
    floating: detached.floating.filter(
      (window) => window.group.viewIds.length > 0,
    ),
  };
};

const insertAt = <T>(items: readonly T[], index: number, item: T): T[] => {
  const clamped = Math.max(0, Math.min(items.length, index));
  return [...items.slice(0, clamped), item, ...items.slice(clamped)];
};

export const openDock = (layout: DockLayout, side: DockSide): DockLayout =>
  layout.docks[side].open && layout.docks[side].openedFor === null
    ? layout
    : updateDock(layout, side, (dock) => ({
        ...dock,
        open: true,
        openedFor: null,
      }));

export const setDockOpen = (
  layout: DockLayout,
  side: DockSide,
  open: boolean,
): DockLayout =>
  open
    ? openDock(layout, side)
    : updateDock(layout, side, (dock) => ({
        ...dock,
        open: false,
        openedFor: null,
      }));

export const raiseWindow = (
  layout: DockLayout,
  windowId: string,
): DockLayout => {
  const window = layout.floating.find((candidate) => candidate.id === windowId);
  if (!window || layout.floating.at(-1) === window) {
    return layout;
  }
  return {
    ...layout,
    floating: [
      ...layout.floating.filter((candidate) => candidate !== window),
      window,
    ],
  };
};

/**
 * Moves a view to a drop target. Dropping a view on the group it already
 * leaves empty, or on a group that no longer exists, changes nothing.
 */
export const moveView = (
  layout: DockLayout,
  viewId: string,
  target: DockDropTarget,
): DockLayout => {
  const origin = findView(layout, viewId);
  if (!origin) {
    return layout;
  }

  if (target.kind === "group" && origin.group.id === target.groupId) {
    // A reorder inside one group keeps the group; the index counts the tab
    // being dragged, so it shifts down once that tab is out of the way.
    const from = origin.group.viewIds.indexOf(viewId);
    const viewIds = origin.group.viewIds.filter((id) => id !== viewId);
    const index = target.index > from ? target.index - 1 : target.index;
    return mapGroups(layout, (group) =>
      group.id === origin.group.id
        ? {
            ...group,
            viewIds: insertAt(viewIds, index, viewId),
            activeViewId: viewId,
          }
        : group,
    );
  }

  if (
    target.kind === "split" &&
    origin.group.id === target.groupId &&
    origin.group.viewIds.length === 1
  ) {
    return layout;
  }

  const detached = detachView(layout, viewId);

  switch (target.kind) {
    case "group": {
      if (!findGroup(detached, target.groupId)) {
        return layout;
      }
      const joined = mapGroups(detached, (group) =>
        group.id === target.groupId
          ? {
              ...group,
              viewIds: insertAt(group.viewIds, target.index, viewId),
              activeViewId: viewId,
            }
          : group,
      );
      const placement = findGroup(joined, target.groupId);
      return placement?.kind === "docked"
        ? openDock(joined, placement.side)
        : placement?.kind === "floating"
          ? raiseWindow(joined, placement.window.id)
          : joined;
    }
    case "split": {
      const placement = findGroup(detached, target.groupId);
      if (placement?.kind !== "docked") {
        return layout;
      }
      const { id, layout: minted } = mintId(detached, "group-");
      const halfWeight = placement.group.weight / 2;
      const split = updateDock(minted, placement.side, (dock) => {
        const groups = dock.groups.map((group) =>
          group.id === target.groupId
            ? { ...group, weight: halfWeight }
            : group,
        );
        const index = groups.findIndex((group) => group.id === target.groupId);
        return {
          ...dock,
          groups: insertAt(
            groups,
            target.edge === "before" ? index : index + 1,
            createDockGroup(id, [viewId], halfWeight),
          ),
        };
      });
      return openDock(split, placement.side);
    }
    case "dock": {
      const { id, layout: minted } = mintId(detached, "group-");
      const added = updateDock(minted, target.side, (dock) => ({
        ...dock,
        groups: [...dock.groups, createDockGroup(id, [viewId])],
      }));
      return openDock(added, target.side);
    }
    case "float": {
      const { id: windowId, layout: withWindowId } = mintId(
        detached,
        "window-",
      );
      const { id: groupId, layout: minted } = mintId(withWindowId, "group-");
      return {
        ...minted,
        floating: [
          ...minted.floating,
          {
            id: windowId,
            rect: target.rect,
            group: createDockGroup(groupId, [viewId]),
          },
        ],
      };
    }
  }
};

/** Makes a view the tab its group shows. */
export const activateView = (layout: DockLayout, viewId: string): DockLayout =>
  mapGroups(layout, (group) =>
    group.viewIds.includes(viewId) && group.activeViewId !== viewId
      ? { ...group, activeViewId: viewId }
      : group,
  );

export const resizeDock = (
  layout: DockLayout,
  side: DockSide,
  size: number,
): DockLayout =>
  layout.docks[side].size === size
    ? layout
    : updateDock(layout, side, (dock) => ({ ...dock, size }));

/** Sets the weights of some of a dock's groups, by group id. */
export const setGroupWeights = (
  layout: DockLayout,
  side: DockSide,
  weights: Readonly<Record<string, number>>,
): DockLayout =>
  updateDock(layout, side, (dock) => ({
    ...dock,
    groups: dock.groups.map((group) => ({
      ...group,
      weight: weights[group.id] ?? group.weight,
    })),
  }));

export const moveWindow = (
  layout: DockLayout,
  windowId: string,
  rect: Rect,
): DockLayout => ({
  ...layout,
  floating: layout.floating.map((window) =>
    window.id === windowId ? { ...window, rect } : window,
  ),
});

/**
 * Brings a view in front of the user: its tab becomes the one its group
 * shows, a closed dock opens for it, and a floating window comes forward.
 */
export const revealView = (layout: DockLayout, viewId: string): DockLayout => {
  const placement = findView(layout, viewId);
  if (!placement) {
    return layout;
  }
  const activated = activateView(layout, viewId);
  if (placement.kind === "floating") {
    return raiseWindow(activated, placement.window.id);
  }
  return activated.docks[placement.side].open
    ? activated
    : updateDock(activated, placement.side, (dock) => ({
        ...dock,
        open: true,
        openedFor: viewId,
      }));
};

/** Closes the dock a view opened by being revealed, once the view is gone. */
export const concealView = (layout: DockLayout, viewId: string): DockLayout => {
  let next = layout;
  for (const side of dockSides) {
    if (layout.docks[side].openedFor === viewId) {
      next = setDockOpen(next, side, false);
    }
  }
  return next;
};

/**
 * Returns a view to a dock: it joins the dock's first group, or starts the
 * dock's first group when the dock has none.
 */
export const dockView = (
  layout: DockLayout,
  viewId: string,
  side: DockSide,
): DockLayout => {
  const detached = detachView(layout, viewId);
  const [firstGroup] = detached.docks[side].groups;
  return firstGroup
    ? moveView(layout, viewId, {
        kind: "group",
        groupId: firstGroup.id,
        index: firstGroup.viewIds.length,
      })
    : moveView(layout, viewId, { kind: "dock", side });
};

/** Docks every view of a floating window back to the dock it calls home. */
export const closeWindow = (
  layout: DockLayout,
  windowId: string,
  homeOf: (viewId: string) => DockSide,
): DockLayout => {
  const window = layout.floating.find((candidate) => candidate.id === windowId);
  if (!window) {
    return layout;
  }
  return window.group.viewIds.reduce(
    (next, viewId) => dockView(next, viewId, homeOf(viewId)),
    layout,
  );
};

/** A view the layout has to account for, and the dock it starts in. */
export type DockViewHome = {
  readonly id: string;
  readonly home: DockSide;
};

/**
 * Fits a layout to the views that exist: views it no longer knows are dropped
 * with any group or window they leave empty, and views it has never placed
 * join their home dock. Run on every layout read from storage, so a layout
 * saved by an older version of the editor still opens.
 */
export const reconcileLayout = (
  layout: DockLayout,
  views: readonly DockViewHome[],
): DockLayout => {
  const known = new Set(views.map((view) => view.id));
  const seen = new Set<string>();
  // Each view keeps its first placement; a duplicate or unknown id is dropped.
  const keep = (group: DockGroup): DockGroup => {
    const viewIds = group.viewIds.filter((id) => {
      if (!known.has(id) || seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    });
    return {
      ...group,
      viewIds,
      activeViewId: viewIds.includes(group.activeViewId)
        ? group.activeViewId
        : (viewIds[0] ?? ""),
    };
  };
  const pruned: DockLayout = {
    ...layout,
    docks: {
      left: {
        ...layout.docks.left,
        groups: layout.docks.left.groups
          .map(keep)
          .filter((group) => group.viewIds.length > 0),
      },
      right: {
        ...layout.docks.right,
        groups: layout.docks.right.groups
          .map(keep)
          .filter((group) => group.viewIds.length > 0),
      },
      bottom: {
        ...layout.docks.bottom,
        groups: layout.docks.bottom.groups
          .map(keep)
          .filter((group) => group.viewIds.length > 0),
      },
    },
    floating: layout.floating
      .map((window) => ({ ...window, group: keep(window.group) }))
      .filter((window) => window.group.viewIds.length > 0),
  };
  return views
    .filter((view) => !seen.has(view.id))
    .reduce((next, view) => {
      const [firstGroup] = next.docks[view.home].groups;
      if (firstGroup) {
        return mapGroups(next, (group) =>
          group.id === firstGroup.id
            ? { ...group, viewIds: [...group.viewIds, view.id] }
            : group,
        );
      }
      const { id, layout: minted } = mintId(next, "group-");
      return updateDock(minted, view.home, (dock) => ({
        ...dock,
        groups: [createDockGroup(id, [view.id])],
      }));
    }, pruned);
};

/** The views of a group the user can see, in tab order. */
export const availableViewIds = (
  group: DockGroup,
  isAvailable: (viewId: string) => boolean,
): string[] => group.viewIds.filter(isAvailable);

/** The tab a group shows: the chosen one while available, else the first. */
export const shownViewId = (
  group: DockGroup,
  isAvailable: (viewId: string) => boolean,
): string | null =>
  isAvailable(group.activeViewId)
    ? group.activeViewId
    : (group.viewIds.find(isAvailable) ?? null);

/** Whether a dock is open and has anything to show. */
export const isDockShown = (
  dock: DockArea,
  isAvailable: (viewId: string) => boolean,
): boolean =>
  dock.open && dock.groups.some((group) => group.viewIds.some(isAvailable));

/** How far each shown dock reaches into the workspace, in CSS pixels. */
export type DockInsets = {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
};

/**
 * The insets the shown docks take out of the workspace, `gap` being the space
 * between a dock and the workspace edge.
 */
export const getDockInsets = (
  layout: DockLayout,
  isAvailable: (viewId: string) => boolean,
  gap: number,
): DockInsets => {
  const insetOf = (side: DockSide) =>
    isDockShown(layout.docks[side], isAvailable)
      ? gap + layout.docks[side].size
      : 0;
  return {
    left: insetOf("left"),
    right: insetOf("right"),
    bottom: insetOf("bottom"),
  };
};
