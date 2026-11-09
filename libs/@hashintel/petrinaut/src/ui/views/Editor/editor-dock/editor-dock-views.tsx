/**
 * The editor's views, as the dock places them. Plain data: each view's module
 * exports only components, so editing a view under React Refresh swaps it in
 * place and the panels keep their arrangement.
 */

import { ActualEventsContent } from "../panels/BottomPanel/subviews/actual-events";
import { CompilationContent } from "../panels/BottomPanel/subviews/compilation";
import { DiagnosticsContent } from "../panels/BottomPanel/subviews/diagnostics";
import { SimulationSettingsContent } from "../panels/BottomPanel/subviews/simulation-settings";
import { ActualTimeline } from "../panels/BottomPanel/subviews/simulation-timeline/actual";
import { SimulationTimeline } from "../panels/BottomPanel/subviews/simulation-timeline/content";
import { TimelineHeaderActions } from "../panels/BottomPanel/subviews/simulation-timeline/header";
import {
  DefinitionsHeaderAction,
  DefinitionsList,
} from "../panels/LeftSideBar/subviews/definitions-list";
import {
  EntitiesTree,
  EntitiesTreeHeaderAction,
} from "../panels/LeftSideBar/subviews/entities-tree";
import {
  NetNavigationList,
  NetsHeaderAction,
} from "../panels/LeftSideBar/subviews/nets-list";
import {
  SearchHeaderAction,
  SearchView,
} from "../panels/LeftSideBar/subviews/search-panel";
import {
  PropertiesHeaderAction,
  PropertiesView,
} from "../panels/PropertiesPanel/properties-view";

import type { DockView } from "../../../dock/dock-view";
import type { EditorDockContext } from "./editor-dock-context";

const inEditMode = (context: EditorDockContext) => context.mode === "edit";

export const editorDockViews: readonly DockView<EditorDockContext>[] = [
  {
    id: "search",
    title: "Search",
    home: "left",
    component: SearchView,
    headerAction: SearchHeaderAction,
    bleed: true,
    isAvailable: (context) => context.isSearchOpen,
    revealWhenAvailable: true,
  },
  {
    id: "definitions",
    title: "Definitions",
    tooltip:
      "Every definition of the net as an expandable cell: places, transitions, token types, equations and parameters.",
    home: "left",
    component: DefinitionsList,
    headerAction: DefinitionsHeaderAction,
    bleed: true,
  },
  {
    id: "entities",
    title: "Entities",
    home: "left",
    component: EntitiesTree,
    headerAction: EntitiesTreeHeaderAction,
    bleed: true,
  },
  {
    id: "nets",
    title: "Nets",
    tooltip:
      "The root net and reusable subnets. Mark subnet places as ports, then instantiate subnets as components in the root net.",
    home: "left",
    component: NetNavigationList,
    headerAction: NetsHeaderAction,
    headerActionMutates: true,
    bleed: true,
    isAvailable: (context) => context.showNetsList,
  },
  {
    id: "properties",
    title: "Properties",
    home: "right",
    component: PropertiesView,
    headerAction: PropertiesHeaderAction,
    bleed: true,
    floatingSize: { width: 380, height: 440 },
    isAvailable: (context) => context.hasPanelTarget,
    revealWhenAvailable: true,
  },
  {
    id: "diagnostics",
    title: "Diagnostics",
    tooltip: "Compilation errors and warnings in your model code.",
    home: "bottom",
    component: DiagnosticsContent,
    isAvailable: inEditMode,
  },
  {
    id: "simulation-settings",
    title: "Simulation Settings",
    tooltip: "Simulation parameters and the computation time step.",
    home: "bottom",
    // Two columns of parameters side by side: too cramped for a side dock.
    orientation: "horizontal",
    component: SimulationSettingsContent,
    bleed: true,
    isAvailable: inEditMode,
  },
  {
    id: "simulation-timeline",
    title: "Timeline",
    tooltip:
      "Compartment time-series of the simulation. Click or drag to scrub through frames.",
    home: "bottom",
    orientation: "horizontal",
    component: SimulationTimeline,
    headerAction: TimelineHeaderActions,
    bleed: true,
    isAvailable: (context) => context.isSimulationActive,
    revealWhenAvailable: true,
  },
  {
    id: "compilation",
    title: "Compilation",
    tooltip:
      "How this net's code lowered to HIR, and what stops it running on the GPU.",
    home: "bottom",
    component: CompilationContent,
    isAvailable: (context) =>
      inEditMode(context) && context.showCompilationOutput,
  },
  {
    id: "actual-timeline",
    title: "Timeline",
    tooltip:
      "Compartment time-series of the actual run. Click or drag to scrub through frames.",
    home: "bottom",
    orientation: "horizontal",
    component: ActualTimeline,
    bleed: true,
    isAvailable: (context) => context.isActualTimelineActive,
    revealWhenAvailable: true,
  },
  {
    id: "actual-events",
    title: "Events",
    tooltip:
      "The Actual mode transition stream, with exports of a recording or the net.",
    home: "bottom",
    component: ActualEventsContent,
    isAvailable: (context) => context.mode === "actual",
  },
];
