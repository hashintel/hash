import { use, useEffect, useRef, useState } from "react";

import { SDCPNContext } from "../document/sdcpn-context";
import { useComposesOnly } from "../document/use-composes-only";
import { ActualModeContext } from "../host/actual-mode-context";
import { usePetrinautNavigation } from "../navigation/navigation";
import { renamedIds } from "../shared/renamed-ids";
import { usePublished } from "../shared/select-from-context";
import { useLatest } from "../shared/use-latest";
import {
  EditorActionsContext,
  EditorModeContext,
  EditorContext,
  type EditorContextValue,
  EditorPublishedContext,
  type EditorState,
  initialEditorState,
} from "./editor-context";
import { createEditorActions } from "./editor-provider/editor-actions";
import {
  createSelectionNavigator,
  selectionFromNavigation,
} from "./editor-provider/selection-navigator";
import { useResolvedLocation } from "./editor-provider/use-resolved-location";
import { navigationResourceToSimulateDrawer } from "./simulate-drawer-location";
import { useSyncEditorToSettings } from "./use-sync-editor-to-settings";
import { useUserSettingsFields } from "./user-settings-context";

type EditorProviderProps = React.PropsWithChildren;

export const EditorProvider: React.FC<EditorProviderProps> = ({ children }) => {
  const userSettings = useUserSettingsFields(
    "cursorMode",
    "isLeftSidebarOpen",
    "isBottomPanelOpen",
    "activeBottomPanelTab",
    "timelineChartType",
  );
  const composesOnly = useComposesOnly();
  const actualMode = use(ActualModeContext);
  const { navigate, state: location } = usePetrinautNavigation();
  const startsInActualMode = actualMode.available;
  const startsWithActualTimeline =
    startsInActualMode &&
    actualMode.initialState !== null &&
    (actualMode.status === "streaming" || actualMode.status === "complete");
  // Navigation-owned fields (mode, Simulate view, drawer, selection) are NOT
  // seeded here: `effectiveState` below derives them from navigation state on
  // every render, so local copies would only be a stale second source of truth.
  const [state, setState] = useState<EditorState>(() => ({
    ...initialEditorState,
    cursorMode: userSettings.cursorMode,
    isLeftSidebarOpen: userSettings.isLeftSidebarOpen,
    isBottomPanelOpen: startsWithActualTimeline
      ? true
      : userSettings.isBottomPanelOpen,
    activeBottomPanelTab: startsWithActualTimeline
      ? "actual-timeline"
      : userSettings.activeBottomPanelTab,
    timelineChartType: userSettings.timelineChartType,
  }));

  // The timeline keeps the metric it shows when the metric's id changes. The
  // context is read, not a part of it: the metrics and the view then change
  // in one commit for what reads both.
  const { metrics } = use(SDCPNContext).petriNetDefinition;
  const [followedMetrics, setFollowedMetrics] = useState(metrics);
  if (followedMetrics !== metrics) {
    setFollowedMetrics(metrics);
    const renamedMetricId =
      state.timelineView.kind === "metric"
        ? renamedIds(followedMetrics, metrics).get(state.timelineView.metricId)
        : undefined;
    if (renamedMetricId !== undefined) {
      setState({
        ...state,
        timelineView: { kind: "metric", metricId: renamedMetricId },
      });
    }
  }

  const resolved = useResolvedLocation();

  const [selectionNavigator] = useState(() =>
    createSelectionNavigator(navigate),
  );
  useEffect(() => selectionNavigator.listen(), [selectionNavigator]);

  useSyncEditorToSettings({
    cursorMode: state.cursorMode,
    isLeftSidebarOpen: state.isLeftSidebarOpen,
    isBottomPanelOpen: state.isBottomPanelOpen,
    activeBottomPanelTab: state.activeBottomPanelTab,
    timelineChartType: state.timelineChartType,
  });

  const selection = selectionFromNavigation(resolved.selection);
  const effectiveState: EditorState = {
    ...state,
    // An editor that only composes has one mode and one view of it, and no
    // tool that draws a place or a transition: one left armed reads as the
    // cursor. Placing a component is composing, so that tool stays.
    globalMode: composesOnly ? "edit" : location.mode,
    editViewMode: composesOnly ? "canvas" : location.editView,
    editionMode:
      composesOnly && state.editionMode !== "add-component"
        ? "cursor"
        : state.editionMode,
    simulateViewMode: location.simulateView,
    simulateDrawer: navigationResourceToSimulateDrawer(
      resolved.simulateResource,
      location.overlay,
    ),
    selection,
    hasSelection: selection.size > 0,
  };

  // One object for the editor's life: `navigate` and `setState` never change,
  // and an action reads the rest when it is called.
  const latest = useLatest(location.overlay);
  const [actions] = useState(() =>
    createEditorActions({
      navigate,
      setState,
      selectionNavigator,
      read: () => latest.current,
    }),
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  const contextValue: EditorContextValue = {
    ...effectiveState,
    ...actions,
    searchInputRef,
  };
  const published = usePublished(contextValue);

  return (
    <EditorPublishedContext value={published}>
      <EditorContext value={contextValue}>
        <EditorActionsContext value={actions}>
          <EditorModeContext
            value={{
              globalMode: effectiveState.globalMode,
              editViewMode: effectiveState.editViewMode,
            }}
          >
            {children}
          </EditorModeContext>
        </EditorActionsContext>
      </EditorContext>
    </EditorPublishedContext>
  );
};
