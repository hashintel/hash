/**
 * SubView registries for the Petrinaut editor panels.
 *
 * Separated from ui.ts to avoid import cycles: view files that define SubViews
 * also consume EditorContext, which imports numeric constants from ui.ts.
 */

import { actualEventsSubView } from "../views/Editor/panels/BottomPanel/subviews/actual-events";
import { compilationSubView } from "../views/Editor/panels/BottomPanel/subviews/compilation";
import { diagnosticsSubView } from "../views/Editor/panels/BottomPanel/subviews/diagnostics";
import { actualTimelineSubView } from "../views/Editor/panels/BottomPanel/subviews/simulation-timeline/actual";
import { simulationTimelineSubView } from "../views/Editor/panels/BottomPanel/subviews/simulation-timeline/main";
import { simulationTokensSubView } from "../views/Editor/panels/BottomPanel/subviews/simulation-tokens/main";
import {
  declarationsSubView,
  entitiesTreeSubView,
  nodesSubView,
} from "../views/Editor/panels/LeftSideBar/subviews/entities-tree";
import { netsListSubView } from "../views/Editor/panels/LeftSideBar/subviews/nets-list";
import { specificationSubView } from "../views/Editor/panels/LeftSideBar/subviews/specification-list";

import type { LeftSidebarEditTab } from "../../react/state/editor-context";
import type { HorizontalTabView } from "../components/sub-view/horizontal/horizontal-tabs-container";
import type { SubView } from "../components/sub-view/types";

export const LEFT_SIDEBAR_SUBVIEWS = [
  entitiesTreeSubView,
  netsListSubView,
] as const satisfies SubView[];

export type LeftSidebarEditTabId = LeftSidebarEditTab;

/**
 * Edit mode splits the left sidebar into tabs, each a vertical stack of sub
 * views. The nets list is filtered out by the panel when subnets are off.
 */
export const LEFT_SIDEBAR_EDIT_TABS = [
  {
    id: "nodes",
    title: "Nodes",
    subViews: [nodesSubView, netsListSubView],
  },
  {
    id: "declarations",
    title: "Declarations",
    subViews: [declarationsSubView],
  },
  {
    id: "specification",
    title: "Specification",
    subViews: [specificationSubView],
  },
] as const satisfies (HorizontalTabView & {
  id: LeftSidebarEditTabId;
  subViews: SubView[];
})[];

// Base subviews always visible in the bottom panel. The run's set-up
// (scenario, time step, max time, initial state) is in the Simulation run settings
// panel on the right, opened from the bottom bar.
export const BOTTOM_PANEL_SUBVIEWS = [
  diagnosticsSubView,
] as const satisfies SubView[];

// Bottom panel subviews visible in Actual mode.
export const ACTUAL_BOTTOM_PANEL_SUBVIEWS = [
  actualTimelineSubView,
  actualEventsSubView,
] as const satisfies SubView[];

// Subviews only visible when simulation is running/paused
export const SIMULATION_ONLY_SUBVIEWS = [
  simulationTimelineSubView,
  simulationTokensSubView,
] as const satisfies SubView[];

// Subviews gated behind a user setting rather than editor state.
export const COMPILATION_SUBVIEWS = [
  compilationSubView,
] as const satisfies SubView[];
