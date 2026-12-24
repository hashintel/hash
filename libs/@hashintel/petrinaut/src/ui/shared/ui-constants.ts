import { GRID_SIZE } from "@hashintel/petrinaut-core";

export { CODE_FONT_FAMILY } from "./fonts";

/** UI-related constants for the Petrinaut editor. */

// Canvas grid
export const SNAP_GRID_SIZE = GRID_SIZE;

// Panel margin (spacing around panels)
export const PANEL_MARGIN = 0;

// Left Sidebar (DEFAULT_LEFT_SIDEBAR_WIDTH lives in react/state/panel-defaults)
export const MIN_LEFT_SIDEBAR_WIDTH = 220;
export const MAX_LEFT_SIDEBAR_WIDTH = 500;
// While the left sidebar lists definitions, whose cells open into code editors
export const MIN_DEFINITIONS_SIDEBAR_WIDTH = 380;
export const MAX_DEFINITIONS_SIDEBAR_WIDTH = 960;

// Properties Panel — right side (DEFAULT_PROPERTIES_PANEL_WIDTH in react/state/panel-defaults)
export const MIN_PROPERTIES_PANEL_WIDTH = 250;
export const MAX_PROPERTIES_PANEL_WIDTH = 800;

// AI assistant, while it is docked beside the workspace
export const MIN_AI_ASSISTANT_WIDTH = 320;
export const MAX_AI_ASSISTANT_WIDTH = 720;

// Viewport controls — the button column at the bottom right of the canvas.
// The width is one `sm` icon button.
export const VIEWPORT_CONTROLS_OFFSET = 12;
const VIEWPORT_CONTROLS_WIDTH = 26;

/** What a control sharing the column's row has to leave free of it. */
export const VIEWPORT_CONTROLS_CLEARANCE =
  VIEWPORT_CONTROLS_OFFSET + VIEWPORT_CONTROLS_WIDTH;

// Bottom bar — the floating toolbar along the bottom of the canvas.
/** Gap between the bar and whatever is below it, canvas or bottom panel. */
export const BOTTOM_BAR_GAP = 24;
export const BOTTOM_BAR_HEIGHT = 42;

// Bottom Panel (DEFAULT_BOTTOM_PANEL_HEIGHT in react/state/panel-defaults)
export const MIN_BOTTOM_PANEL_HEIGHT = 100;
export const MAX_BOTTOM_PANEL_HEIGHT = 600;
