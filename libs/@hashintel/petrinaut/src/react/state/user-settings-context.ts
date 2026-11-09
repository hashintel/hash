import { createContext } from "react";

import type {
  CanvasViewport,
  SavedCanvasViewport,
} from "./canvas-viewport-context";
import type { CursorMode, TimelineChartType } from "./editor-context";
import type { SelectionItem } from "@hashintel/petrinaut-core";

export type ArcRendering = "smoothstep" | "bezier" | "custom";

/**
 * How the panels around the canvas sit: flush against each other and the
 * edges, or apart as rounded slabs with a small or a roomier gap.
 */
export type PanelStyle = "flush" | "snug" | "roomy";

/**
 * Where a definition picked in the Definitions list is edited: expanded in
 * place in the list, or in the Properties panel beside the canvas.
 */
export type DefinitionEditing = "inline" | "panel";

/** The order the Definitions list follows: as stored, or along token flow. */
export type DefinitionsOrder = "document" | "topological";

/** A kind of definition the Definitions list can show or hide. */
export type DefinitionKind = Exclude<
  SelectionItem["type"],
  "arc" | "componentInstance"
>;

export type SubViewSectionSettings = {
  collapsed: boolean;
  /** Last known panel height in pixels */
  height?: number;
};

/** Outer key: container name, inner key: subview ID */
export type SubViewPanelsSettings = Record<
  string,
  Record<string, SubViewSectionSettings>
>;

export type UserSettings = {
  showAnimations: boolean;
  keepPanelsMounted: boolean;
  compactNodes: boolean;
  enableExperimentalIconPack: boolean;
  enableAutomaticArcConnections: boolean;
  arcRendering: ArcRendering;
  cursorMode: CursorMode;
  panelStyle: PanelStyle;
  definitionEditing: DefinitionEditing;
  definitionsOrder: DefinitionsOrder;
  /** Kinds the Definitions list leaves out. */
  hiddenDefinitionKinds: readonly DefinitionKind[];
  /**
   * Where the editor's panels were left: which docks are open, their sizes,
   * the tab groups and floating windows. Opaque here: the editor's dock owns
   * the shape and validates it when it reads it back.
   */
  dockLayout: unknown;
  timelineChartType: TimelineChartType;
  showMinimap: boolean;
  snapToGrid: boolean;
  /**
   * Whether resting the pointer on a node highlights its neighbourhood.
   * Off, the canvas answers only to the selection.
   */
  highlightOnHover: boolean;
  partialSelection: boolean;
  enableNetComponents: boolean;
  /**
   * Shows the Compilation tab in the bottom panel, which reports how the net's
   * user code lowered to HIR and what the GPU backend can take.
   *
   * Off by default: it explains the compiler rather than the model, so it is
   * only useful when you are debugging why something did not compile.
   */
  showCompilationOutput: boolean;
  /** Plugins the user switched off in the Plugins section, by id. */
  disabledPluginIds: readonly string[];
  /**
   * The plugin whose assistant the user chose, by id. While it is not
   * running, the editor shows the assistant of the first running plugin that
   * provides one.
   */
  assistantPluginId: string | null;
  subViewPanels: SubViewPanelsSettings;
  /** Where each document's canvas was last left, keyed by document id. */
  canvasViewports: Record<string, SavedCanvasViewport>;
};

export type UserSettingsActions = {
  setShowAnimations: (value: boolean) => void;
  setKeepPanelsMounted: (value: boolean) => void;
  setCompactNodes: (value: boolean) => void;
  setEnableExperimentalIconPack: (value: boolean) => void;
  setEnableAutomaticArcConnections: (value: boolean) => void;
  setArcRendering: (value: ArcRendering) => void;
  setPanelStyle: (value: PanelStyle) => void;
  setDefinitionEditing: (value: DefinitionEditing) => void;
  setDefinitionsOrder: (value: DefinitionsOrder) => void;
  setHiddenDefinitionKinds: (value: readonly DefinitionKind[]) => void;
  setDockLayout: (value: unknown) => void;
  setCursorMode: (value: CursorMode) => void;
  setTimelineChartType: (value: TimelineChartType) => void;
  setShowMinimap: (value: boolean) => void;
  setSnapToGrid: (value: boolean) => void;
  setHighlightOnHover: (value: boolean) => void;
  setPartialSelection: (value: boolean) => void;
  setEnableNetComponents: (value: boolean) => void;
  setShowCompilationOutput: (value: boolean) => void;
  setPluginEnabled: (pluginId: string, enabled: boolean) => void;
  setAssistantPluginId: (pluginId: string) => void;
  updateSubViewSection: (
    containerName: string,
    sectionId: string,
    update: Partial<SubViewSectionSettings>,
  ) => void;
  setCanvasViewport: (petriNetId: string, viewport: CanvasViewport) => void;
};

export type UserSettingsContextValue = UserSettings & UserSettingsActions;

export const defaultUserSettings: UserSettings = {
  showAnimations: true,
  keepPanelsMounted: true,
  compactNodes: false,
  enableExperimentalIconPack: true,
  enableAutomaticArcConnections: false,
  arcRendering: "custom",
  cursorMode: "pan",
  panelStyle: "flush",
  definitionEditing: "inline",
  definitionsOrder: "document",
  hiddenDefinitionKinds: [],
  dockLayout: null,
  timelineChartType: "run",
  showMinimap: true,
  snapToGrid: true,
  highlightOnHover: true,
  partialSelection: true,
  enableNetComponents: false,
  showCompilationOutput: false,
  disabledPluginIds: [],
  assistantPluginId: null,
  subViewPanels: {},
  canvasViewports: {},
};

/**
 * The value outside any provider. `UserSettingsProvider` compares against it
 * to tell whether an ancestor already provides the settings.
 */
export const defaultUserSettingsContextValue: UserSettingsContextValue = {
  ...defaultUserSettings,
  setShowAnimations: () => {},
  setKeepPanelsMounted: () => {},
  setCompactNodes: () => {},
  setEnableExperimentalIconPack: () => {},
  setEnableAutomaticArcConnections: () => {},
  setArcRendering: () => {},
  setPanelStyle: () => {},
  setDefinitionEditing: () => {},
  setDefinitionsOrder: () => {},
  setHiddenDefinitionKinds: () => {},
  setDockLayout: () => {},
  setCursorMode: () => {},
  setTimelineChartType: () => {},
  setShowMinimap: () => {},
  setSnapToGrid: () => {},
  setHighlightOnHover: () => {},
  setPartialSelection: () => {},
  setEnableNetComponents: () => {},
  setShowCompilationOutput: () => {},
  setPluginEnabled: () => {},
  setAssistantPluginId: () => {},
  updateSubViewSection: () => {},
  setCanvasViewport: () => {},
};

export const UserSettingsContext = createContext<UserSettingsContextValue>(
  defaultUserSettingsContextValue,
);
