import { type ReactNode, use, useLayoutEffect, useState } from "react";

import { ActiveNetContext } from "../../react/document/active-net-context";
import { PetrinautInstanceContext } from "../../react/document/instance-context";
import { useReadOnlyReason } from "../../react/editing/use-read-only-reason";
import { ExperimentHostContext } from "../../react/experiment-host/context";
import { ExperimentsContext } from "../../react/experiments/context";
import { ErrorTrackerContext } from "../../react/host/error-tracker-context";
import { NetManagementContext } from "../../react/host/net-management-context";
import { LanguageClientContext } from "../../react/lsp/context";
import { usePetrinautNavigation } from "../../react/navigation/navigation";
import { NotificationsContext } from "../../react/notifications/context";
import { OptimizationsContext } from "../../react/optimizations/context";
import {
  useEditorActions,
  useEditorState,
} from "../../react/state/editor-context";
import { useOpenVisualizer } from "../../react/state/use-open-net-visualizers";
import { useRevealInEditor } from "../../react/state/use-reveal-in-editor";
import { ObjectViewsContext } from "../object-views/use-object-view";
import { TourPlayerContext } from "../tour/tour-player-context";
import {
  createEditorInUse,
  createPluginEditor,
  PluginEditorContext,
  type PluginEditorRuntime,
  type PluginEditorSnapshot,
} from "./plugin-editor";
import { createCanvasRegistration } from "./plugin-editor/canvas-registration";

import type { Petrinaut } from "@hashintel/petrinaut-core";

const usePluginEditorSnapshot = (): PluginEditorSnapshot => {
  const { title, setTitle, existingNets, createNewNet, loadPetriNet } =
    use(NetManagementContext);
  const { clearSelection, openWindow, updateWindow, closeWindow } =
    useEditorActions();
  const { activeComponentId } = use(ActiveNetContext);
  const { experiments } = use(ExperimentsContext);
  const { optimizationUnavailableReason = null } = use(OptimizationsContext);
  const { runExperiment } = use(ExperimentHostContext);
  const { diagnostics, requestDiagnostics } = use(LanguageClientContext);
  const { addNotification } = use(NotificationsContext);
  const { captureException } = use(ErrorTrackerContext);
  const readOnlyReason = useReadOnlyReason();
  const reveal = useRevealInEditor();
  const navigation = usePetrinautNavigation();
  const openWindows = useEditorState((editor) => editor.openWindows);
  const hasSelection = useEditorState((editor) => editor.selection.size > 0);
  const visualizerId = useOpenVisualizer()?.id;

  return {
    state: {
      readOnlyReason,
      activeComponentId,
      setTitle,
      createNewNet,
      loadPetriNet,
      openVisualizer:
        visualizerId === undefined
          ? undefined
          : { type: "visualizer", id: visualizerId },
      hasSelection,
      clearSelection,
      navigate: navigation.navigate,
      reveal,
      requestDiagnostics,
      runExperiment,
      addNotification,
      captureException,
      openWindow,
      updateWindow,
      closeWindow,
    },
    title,
    diagnostics,
    records: experiments,
    optimizationUnavailableReason,
    navigation: navigation.state,
    existingNets,
    openWindows,
  };
};

const useCoreInstance = (): Petrinaut => {
  const instance = use(PetrinautInstanceContext);
  if (!instance) {
    throw new Error(
      "Petrinaut plugins must run inside <PetrinautProvider> (or <Petrinaut>).",
    );
  }

  return instance;
};

/**
 * Copies the snapshot into the editor's stores, first in each commit's layout
 * phase, and holds the editor as the one in use for as long as it does.
 */
const PluginEditorSync = ({
  editor,
  snapshot,
}: {
  editor: PluginEditorRuntime;
  snapshot: PluginEditorSnapshot;
}) => {
  useLayoutEffect(() => editor.hold(), [editor]);
  useLayoutEffect(() => editor.sync(snapshot), [editor, snapshot]);

  return null;
};

/**
 * Builds a plugin editor for each core instance and keeps its stores current.
 * Reading the editor's providers re-renders this component and the sync, not
 * `children`.
 */
export const PluginEditorProvider = ({ children }: { children: ReactNode }) => {
  const instance = useCoreInstance();
  const objectViews = use(ObjectViewsContext);
  const tours = use(TourPlayerContext);
  const [canvas] = useState(createCanvasRegistration);
  const snapshot = usePluginEditorSnapshot();
  const [editorInUse] = useState(createEditorInUse);
  const parts = {
    instance,
    canvas,
    objectViews,
    tours,
    editorInUse,
    snapshot,
  };
  const [editor, setEditor] = useState(() =>
    createPluginEditor({ generation: 0, ...parts }),
  );
  // A new instance for the same document (the host toggled `readonly`).
  if (editor.instance !== instance) {
    setEditor(
      createPluginEditor({ generation: editor.generation + 1, ...parts }),
    );
  }

  return (
    <PluginEditorContext value={editor}>
      <PluginEditorSync editor={editor} snapshot={snapshot} />
      {children}
    </PluginEditorContext>
  );
};
