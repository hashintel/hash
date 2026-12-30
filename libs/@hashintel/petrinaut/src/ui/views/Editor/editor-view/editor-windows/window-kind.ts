import type {
  OpenWindowOf,
  WindowKindName,
} from "../../../../../react/state/open-windows";
import type { WindowSize } from "../../shared/window-frame/window-host";
import type { ComponentType } from "react";

/** What the layer needs to draw the windows of one kind. */
export type WindowKind<Kind extends WindowKindName> = {
  /**
   * Draws one window of the kind: a `WindowFrame` around what the entry
   * shows, or `WindowGone` when that is gone.
   */
  readonly Component: ComponentType<{ readonly window: OpenWindowOf<Kind> }>;
  /** The size a window of the kind opens at, in pixels. */
  readonly size: WindowSize;
  /** The smallest a resize makes it, in pixels. */
  readonly minSize: WindowSize;
};

/** The table of kinds: one row for each kind a window can be. */
export type WindowKinds = {
  readonly [Kind in WindowKindName]: WindowKind<Kind>;
};
