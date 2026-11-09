import { use } from "react";

import { ActualModeContext } from "../../../../react/actual-mode-context";
import { SimulationContext } from "../../../../react/simulation/context";
import { EditorContext } from "../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../react/state/sdcpn-context";
import { usePropertiesTarget } from "../../../../react/state/use-selection";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";

import type { EditorGlobalMode } from "../../../../react/state/editor-context";
import type { SelectionItem } from "@hashintel/petrinaut-core";

/** What decides whether each of the editor's views has anything to show. */
export type EditorDockContext = {
  readonly mode: EditorGlobalMode;
  /** A simulation run exists to draw a timeline for. */
  readonly isSimulationActive: boolean;
  /** Actual mode is streaming, or has streamed, a run. */
  readonly isActualTimelineActive: boolean;
  readonly showCompilationOutput: boolean;
  readonly showNetsList: boolean;
  /**
   * Something is selected or pinned that the Properties panel has to show:
   * a multiple selection, an item the Definitions list cannot edit inline,
   * any item while definitions are edited in the panel, or the pinned item.
   */
  readonly hasPanelTarget: boolean;
  readonly isSearchOpen: boolean;
};

/** Whether the Definitions list has a cell to edit this item in. */
const editsInline = (item: SelectionItem): boolean =>
  item.type !== "arc" && item.type !== "componentInstance";

export const useEditorDockContext = (): EditorDockContext => {
  const { globalMode, isSearchOpen, pinnedPropertiesItem } = use(EditorContext);
  const { state: simulationState } = use(SimulationContext);
  const actualMode = use(ActualModeContext);
  const { extensions } = use(SDCPNContext);
  const { showCompilationOutput, enableNetComponents, definitionEditing } =
    use(UserSettingsContext);
  const panelTarget = usePropertiesTarget();
  const hasPanelTarget =
    panelTarget.kind === "multi" ||
    (panelTarget.kind === "single" &&
      (definitionEditing === "panel" ||
        pinnedPropertiesItem !== null ||
        !editsInline(panelTarget.item)));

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
    hasPanelTarget,
    isSearchOpen,
  };
};
