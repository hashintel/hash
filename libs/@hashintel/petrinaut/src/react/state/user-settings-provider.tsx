import { use, useEffect, useState } from "react";

import {
  defaultUserSettings,
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "./user-settings-context";
import { rememberCanvasViewport } from "./user-settings-provider/remember-canvas-viewport";

import type { CanvasViewport } from "./canvas-viewport-context";
import type { CursorMode, TimelineChartType } from "./editor-context";
import type {
  ArcRendering,
  DefinitionEditing,
  DefinitionKind,
  DefinitionsOrder,
  PanelStyle,
  SubViewSectionSettings,
  UserSettings,
} from "./user-settings-context";

const STORAGE_KEY = "petrinaut:user-settings";

/** The persisted blob, including keys no longer part of `UserSettings`. */
type PersistedUserSettings = Partial<UserSettings> & {
  computeBackend?: "cpu" | "webgpu";
  webGpuEnabled?: boolean;
  enableParameterSweeps?: boolean;
  enableInBrowserOptimization?: boolean;
  /**
   * Chose between the entities tree and a stack of lists in the left panel.
   * The tree is the only rendering, so the key is dropped on the next write.
   */
  useEntitiesTreeView?: boolean;
  /**
   * Toggled the study drawer's locally computed objective surface, which
   * went with the Optimizations tab. Dropped on the next write.
   */
  enableOptimizationSurface?: boolean;
  /**
   * Gated the scenario form while it was experimental. The form is the only
   * scenario form, so the key is dropped on the next write.
   */
  enableAdHocScenarios?: boolean;
  enableNotebookView?: boolean;
  /** Showed a host's Brunch demo affordances. Dropped on the next write. */
  brunchDemoMode?: boolean;
  /** Opened the built-in welcome guide on init. Dropped on the next write. */
  showWalkthroughOnInit?: boolean;
  /**
   * The fixed panels' state, from before the panels became a dock layout.
   * Dropped on the next write.
   */
  isLeftSidebarOpen?: boolean;
  leftSidebarWidth?: number;
  propertiesPanelWidth?: number;
  isBottomPanelOpen?: boolean;
  bottomPanelHeight?: number;
  activeBottomPanelTab?: string;
};

const loadSettings = (): UserSettings => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      // Destructured rather than read through the spread, so the dead key is
      // dropped from storage on the next write instead of persisting forever.
      const {
        computeBackend: _computeBackend,
        webGpuEnabled: _webGpuEnabled,
        enableParameterSweeps: _enableParameterSweeps,
        enableInBrowserOptimization: _enableInBrowserOptimization,
        useEntitiesTreeView: _useEntitiesTreeView,
        enableOptimizationSurface: _enableOptimizationSurface,
        enableAdHocScenarios: _enableAdHocScenarios,
        enableNotebookView: _enableNotebookView,
        brunchDemoMode: _brunchDemoMode,
        showWalkthroughOnInit: _showWalkthroughOnInit,
        isLeftSidebarOpen: _isLeftSidebarOpen,
        leftSidebarWidth: _leftSidebarWidth,
        propertiesPanelWidth: _propertiesPanelWidth,
        isBottomPanelOpen: _isBottomPanelOpen,
        bottomPanelHeight: _bottomPanelHeight,
        activeBottomPanelTab: _activeBottomPanelTab,
        ...parsed
      } = JSON.parse(raw) as PersistedUserSettings;
      return {
        ...defaultUserSettings,
        ...parsed,
      };
    }
  } catch {
    // Ignore corrupted or unavailable localStorage
  }
  return defaultUserSettings;
};

const OwnedUserSettingsProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [state, setState] = useState<UserSettings>(loadSettings);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore write failures (e.g. quota exceeded)
    }
  }, [state]);

  const contextValue = {
    ...state,
    setShowAnimations: (value: boolean) =>
      setState((prev) => ({ ...prev, showAnimations: value })),
    setKeepPanelsMounted: (value: boolean) =>
      setState((prev) => ({ ...prev, keepPanelsMounted: value })),
    setCompactNodes: (value: boolean) =>
      setState((prev) => ({ ...prev, compactNodes: value })),
    setEnableExperimentalIconPack: (value: boolean) =>
      setState((settings) => ({
        ...settings,
        enableExperimentalIconPack: value,
      })),
    setEnableAutomaticArcConnections: (value: boolean) =>
      setState((settings) => ({
        ...settings,
        enableAutomaticArcConnections: value,
      })),
    setArcRendering: (value: ArcRendering) =>
      setState((prev) => ({ ...prev, arcRendering: value })),
    setCursorMode: (value: CursorMode) =>
      setState((prev) => ({ ...prev, cursorMode: value })),
    setPanelStyle: (value: PanelStyle) =>
      setState((prev) => ({ ...prev, panelStyle: value })),
    setDefinitionEditing: (value: DefinitionEditing) =>
      setState((prev) => ({ ...prev, definitionEditing: value })),
    setDefinitionsOrder: (value: DefinitionsOrder) =>
      setState((prev) => ({ ...prev, definitionsOrder: value })),
    setHiddenDefinitionKinds: (value: readonly DefinitionKind[]) =>
      setState((prev) => ({ ...prev, hiddenDefinitionKinds: value })),
    setDockLayout: (value: unknown) =>
      setState((prev) => ({ ...prev, dockLayout: value })),
    setTimelineChartType: (value: TimelineChartType) =>
      setState((prev) => ({ ...prev, timelineChartType: value })),
    setShowMinimap: (value: boolean) =>
      setState((prev) => ({ ...prev, showMinimap: value })),
    setSnapToGrid: (value: boolean) =>
      setState((prev) => ({ ...prev, snapToGrid: value })),
    setHighlightOnHover: (value: boolean) =>
      setState((prev) => ({ ...prev, highlightOnHover: value })),
    setPartialSelection: (value: boolean) =>
      setState((prev) => ({ ...prev, partialSelection: value })),
    setEnableNetComponents: (value: boolean) =>
      setState((prev) => ({ ...prev, enableNetComponents: value })),
    setShowCompilationOutput: (value: boolean) =>
      setState((prev) => ({ ...prev, showCompilationOutput: value })),
    setPluginEnabled: (pluginId: string, enabled: boolean) =>
      setState((prev) => ({
        ...prev,
        disabledPluginIds: [
          ...prev.disabledPluginIds.filter((id) => id !== pluginId),
          ...(enabled ? [] : [pluginId]),
        ],
      })),
    setAssistantPluginId: (pluginId: string) =>
      setState((prev) => ({ ...prev, assistantPluginId: pluginId })),
    setCanvasViewport: (petriNetId: string, viewport: CanvasViewport) => {
      // Stamped out here: an updater runs more than once and has to be pure.
      const savedAt = Date.now();
      setState((prev) => ({
        ...prev,
        canvasViewports: rememberCanvasViewport(
          prev.canvasViewports,
          petriNetId,
          viewport,
          savedAt,
        ),
      }));
    },
    updateSubViewSection: (
      containerName: string,
      sectionId: string,
      update: Partial<SubViewSectionSettings>,
    ) =>
      setState((prev) => {
        const existing = prev.subViewPanels[containerName]?.[sectionId];
        const merged: SubViewSectionSettings = {
          collapsed: existing?.collapsed ?? false,
          ...update,
        };
        return {
          ...prev,
          subViewPanels: {
            ...prev.subViewPanels,
            [containerName]: {
              ...prev.subViewPanels[containerName],
              [sectionId]: merged,
            },
          },
        };
      }),
  };

  return (
    <UserSettingsContext value={contextValue}>{children}</UserSettingsContext>
  );
};

/**
 * Provides the persisted user settings. A host may mount it above
 * `Petrinaut` to share the settings with its own components; the editor's
 * own instance then reuses that ancestor, so one state owns the storage key.
 */
export const UserSettingsProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const ancestor = use(UserSettingsContext);
  return ancestor === defaultUserSettingsContextValue ? (
    <OwnedUserSettingsProvider>{children}</OwnedUserSettingsProvider>
  ) : (
    children
  );
};
