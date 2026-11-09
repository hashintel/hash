import {
  createDockGroup,
  type DockArea,
  type DockLayout,
  type DockSide,
} from "./dock-layout";

import type { Size } from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

/**
 * The shape a view needs. A horizontal view, such as a timeline chart, docks
 * only along the bottom; a vertical one only along the sides. Either floats.
 */
export type DockViewOrientation = "horizontal" | "vertical";

/**
 * A view the dock can place: what it renders, where it starts, and when it is
 * there to show. `Context` is whatever the host derives availability from.
 *
 * Descriptors are plain data and reference their components, so a view's
 * module exports only components and stays a React Refresh boundary: editing
 * a view swaps its component in place and the layout around it survives.
 */
export type DockView<Context> = {
  readonly id: string;
  readonly title: string;
  readonly tooltip?: string;
  readonly icon?: ComponentType<{ size: number }>;
  /** The view's content, mounted while its tab is the one its group shows. */
  readonly component: ComponentType;
  /** Controls for the group header while this view's tab is shown. */
  readonly headerAction?: ComponentType;
  /**
   * Whether the header action creates, deletes or clears something, so a
   * presentation that hides mutation actions hides it.
   */
  readonly headerActionMutates?: boolean;
  /** The content runs edge to edge instead of sitting in the group padding. */
  readonly bleed?: boolean;
  /** The dock the view starts in and returns to when its window closes. */
  readonly home: DockSide;
  readonly orientation?: DockViewOrientation;
  /** The size of a floating window opened for this view. */
  readonly floatingSize?: Size;
  /** Whether the view has anything to show. Always, when omitted. */
  readonly isAvailable?: (context: Context) => boolean;
  /**
   * Reveal the view each time it becomes available, opening its dock if
   * needed, and close that dock again once the view goes away.
   */
  readonly revealWhenAvailable?: boolean;
};

export const defaultFloatingSize: Size = { width: 360, height: 320 };

export const horizontalFloatingSize: Size = { width: 640, height: 280 };

export const floatingSizeOf = (view: DockView<never>): Size =>
  view.floatingSize ??
  (view.orientation === "horizontal"
    ? horizontalFloatingSize
    : defaultFloatingSize);

export const canDockAt = (
  view: Pick<DockView<never>, "orientation">,
  side: DockSide,
): boolean =>
  view.orientation === undefined ||
  (view.orientation === "horizontal") === (side === "bottom");

/** How a dock starts out. */
export type DockDefaults = { readonly size: number; readonly open: boolean };

/**
 * The layout a catalog starts from: each dock holds one group with the views
 * that call it home, in catalog order.
 */
export const createDefaultLayout = (
  views: readonly Pick<DockView<never>, "id" | "home">[],
  defaults: Readonly<Record<DockSide, DockDefaults>>,
): DockLayout => {
  const dockFor = (side: DockSide): DockArea => {
    const viewIds = views
      .filter((view) => view.home === side)
      .map((view) => view.id);
    return {
      ...defaults[side],
      openedFor: null,
      groups:
        viewIds.length > 0 ? [createDockGroup(`group-${side}`, viewIds)] : [],
    };
  };
  return {
    docks: {
      left: dockFor("left"),
      right: dockFor("right"),
      bottom: dockFor("bottom"),
    },
    floating: [],
    nextId: 0,
  };
};
