import { use } from "react";

import { EditorContext } from "../../react/state/editor-context";
import { useDock } from "../dock/dock-context";
import { usePetrinautPresentation } from "../views/shared/presentation-context";

import type { DockInsets } from "../dock/dock-layout";

/** How much of the canvas each edge's panels cover, in CSS pixels. */
export interface CanvasInsets {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
}

/** The AI assistant state the insets are derived from, beside the docks. */
export interface AssistantLayoutState {
  readonly isAiAssistantOpen: boolean;
  readonly aiAssistantWidth: number;
  readonly aiAssistantDockHeight: number | null;
  readonly isAiAssistantCollapsed: boolean;
}

interface CanvasInsetOptions {
  /** The viewport column clears the compact dock above, not beside it. */
  readonly aboveCollapsedDock?: boolean;
}

/**
 * The docks' insets, widened where a compact Voice dock sits at the right
 * edge. The expanded, docked assistant has its own column outside the
 * canvas, and a movable assistant reserves no edge.
 */
export const getCanvasInsets = (
  docks: DockInsets,
  assistant: AssistantLayoutState,
  { aboveCollapsedDock = false }: CanvasInsetOptions = {},
): CanvasInsets => {
  const compactDock =
    assistant.isAiAssistantOpen && assistant.isAiAssistantCollapsed;
  const dockHeight =
    aboveCollapsedDock && compactDock ? assistant.aiAssistantDockHeight : null;
  return {
    left: docks.left,
    right: Math.max(
      docks.right,
      compactDock && dockHeight === null ? assistant.aiAssistantWidth + 12 : 0,
    ),
    bottom: Math.max(docks.bottom, dockHeight === null ? 0 : dockHeight + 12),
  };
};

/**
 * What the docked panels take out of the canvas, for the controls that float
 * over it and have to keep clear of them.
 *
 * The panels overlay the canvas rather than shrinking it, so a floating
 * control cannot read this off its own layout. Floating windows reserve
 * nothing: the user put them where they are.
 */
const NO_INSETS: CanvasInsets = { left: 0, right: 0, bottom: 0 };

export const useCanvasInsets = (options?: CanvasInsetOptions): CanvasInsets => {
  const presentation = usePetrinautPresentation();
  const editor = use(EditorContext);
  const dock = useDock();

  // Where the panels sit beside the canvas rather than over it, the canvas is
  // already the space it occupies and there is nothing to keep clear of.
  return presentation.panelsOverlayCanvas
    ? getCanvasInsets(dock.state.insets, editor, options)
    : NO_INSETS;
};
