import { ActualEventsContent } from "./subviews/actual-events";
import { CompilationContent } from "./subviews/compilation";
import { DiagnosticsPanel } from "./subviews/diagnostics";
import {
  NetVisualizerContent,
  NetVisualizerHeaderAction,
} from "./subviews/net-visualizer";
import { SimulationSettingsContent } from "./subviews/simulation-settings";
import { ActualTimeline } from "./subviews/timeline/actual-timeline";
import { EventTimelineHeaderActions } from "./subviews/timeline/timeline-header-actions";
import { VisualizedEventTimeline } from "./subviews/timeline/visualized-timeline";

import type { SubView } from "../../../../sub-view/types";

// The bottom panel's own tabs. `panel.tsx` decides which of them show.

export const diagnosticsSubView: SubView = {
  id: "diagnostics",
  title: "Diagnostics",
  tooltip:
    "View the class of your net, and the problems in its code and its composition.",
  component: DiagnosticsPanel,
};

export const simulationSettingsSubView: SubView = {
  id: "simulation-settings",
  title: "Simulation Settings",
  tooltip: "Configure simulation parameters and the computation time step.",
  component: SimulationSettingsContent,
  noPadding: true,
};

/** Listed while the net's token types are on: visualizers belong to them. */
export const netVisualizerSubView: SubView = {
  id: "net-visualizer",
  title: "Visualizer",
  tooltip:
    "Draw the whole state of the open net in pictures of your own. A component's first picture also shows on the cards of its instances.",
  component: NetVisualizerContent,
  headerAction: NetVisualizerHeaderAction,
  noPadding: true,
};

/** The Timeline tab of a run or a Stochastic simulation. */
export const eventTimelineSubView: SubView = {
  id: "simulation-timeline",
  title: "Timeline",
  tooltip:
    "View the simulation over time, beside a visualizer of the net if it has one. Drag to scrub, scroll sideways to pan, pinch or scroll to zoom.",
  component: VisualizedEventTimeline,
  headerAction: EventTimelineHeaderActions,
  noPadding: true,
};

/** Listed only while the `showCompilationOutput` setting is on. */
export const compilationSubView: SubView = {
  id: "compilation",
  title: "Compilation",
  tooltip:
    "How this net's code lowered to HIR, and what stops it running on the GPU.",
  component: CompilationContent,
};

export const actualTimelineSubView: SubView = {
  id: "actual-timeline",
  title: "Timeline",
  tooltip:
    "View the actual execution timeline with compartment time-series. Click/drag to scrub through frames.",
  component: ActualTimeline,
  noPadding: true,
};

export const actualEventsSubView: SubView = {
  id: "actual-events",
  title: "Events",
  tooltip:
    "Inspect the Actual mode transition stream and export a recording or the net.",
  component: ActualEventsContent,
};
