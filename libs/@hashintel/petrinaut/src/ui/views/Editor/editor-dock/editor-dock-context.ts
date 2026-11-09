import { use } from "react";

import { ActualModeContext } from "../../../../react/actual-mode-context";
import { SimulationContext } from "../../../../react/simulation/context";
import { EditorContext } from "../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../react/state/sdcpn-context";
import { usePropertiesTarget } from "../../../../react/state/use-selection";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";

import type { EditorGlobalMode } from "../../../../react/state/editor-context";

/** What decides whether each of the editor's views has anything to show. */
export type EditorDockContext = {
  readonly mode: EditorGlobalMode;
  /** A simulation run exists to draw a timeline for. */
  readonly isSimulationActive: boolean;
  /** Actual mode is streaming, or has streamed, a run. */
  readonly isActualTimelineActive: boolean;
  readonly showCompilationOutput: boolean;
  readonly showNetsList: boolean;
  /** Something is selected or pinned whose properties can be shown. */
  readonly hasPanelTarget: boolean;
  readonly isSearchOpen: boolean;
};

export const useEditorDockContext = (): EditorDockContext => {
  const { globalMode, isSearchOpen } = use(EditorContext);
  const { state: simulationState } = use(SimulationContext);
  const actualMode = use(ActualModeContext);
  const { extensions } = use(SDCPNContext);
  const { showCompilationOutput, enableNetComponents } =
    use(UserSettingsContext);
  const panelTarget = usePropertiesTarget();

  const isActualMode = globalMode === "actual";
  return {
    mode: globalMode,
    isSimulationActive:
      !isActualMode &&
      (simulationState === "Running" ||
        simulationState === "Paused" ||
        simulationState === "Complete"),
    isActualTimelineActive:
      isActualMode &&
      actualMode.available &&
      actualMode.initialState !== null &&
      (actualMode.status === "streaming" || actualMode.status === "complete"),
    showCompilationOutput,
    showNetsList: extensions.subnets && enableNetComponents,
    hasPanelTarget: panelTarget.kind !== "none",
    isSearchOpen,
  };
};
