/**
 * @layerRoot ui.views.editor
 * @role Arranges the panels, toolbars and dialogs around the canvas
 */

import { Activity, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import {
  useEditorActions,
  useEditorMode,
} from "../../../react/state/editor-context";
import { useSelectionCleanup } from "../../../react/state/use-selection-cleanup";
import { useAssistantChoice } from "../../plugins/plugin-assistant";
import { useCanvasRegistration } from "../../plugins/plugin-editor";
import { PluginRoots } from "../../plugins/plugin-outlets";
import { Stack } from "../../shared/stack";
import { PetrinautIconProvider } from "../shared/icon-provider";
import { BottomBar } from "./components/BottomBar/bottom-bar";
import { TopBar } from "./components/TopBar/top-bar";
import { CanvasRegion } from "./editor-view/canvas-region";
import { CodeNavigationProvider } from "./editor-view/code-navigation-provider";
import {
  AssistantCommands,
  EditorAssistantPanel,
} from "./editor-view/editor-assistant";
import { EditorResizers } from "./editor-view/editor-resizers";
import { EditorWindows } from "./editor-view/editor-windows";
import { windowKinds } from "./editor-view/editor-windows/window-kinds";
import { EmptyNetPrompt } from "./editor-view/empty-net-prompt";
import { UserSettings } from "./editor-view/user-settings";
import { BottomPanel } from "./panels/BottomPanel/panel";
import { LeftSideBar } from "./panels/LeftSideBar/panel";
import { PropertiesPanel } from "./panels/PropertiesPanel/panel";
import {
  SimulateView,
  SimulateViewTabs,
} from "./panels/SimulateView/simulate-view";
import { SimulationCreationDrawer } from "./panels/SimulateView/simulation-creation-drawer";
import { SimulationWorkspace } from "./shared/simulation-workspace";
import { EditorCommands } from "./use-editor-commands";

// The remaining space under the TopBar, never 100% of the root: a full-height
// row overflows the root by the TopBar's height, and although the root hides
// overflow, scrollIntoView can still scroll it programmatically — pushing the
// TopBar out of view.
const rowContainerStyle = css({
  position: "relative",
  containerType: "inline-size",
  flex: "[1]",
  minWidth: "[0]",
  minHeight: "[0]",
  userSelect: "none",
});

const canvasContainerStyle = css({
  minWidth: "[0]",
  minHeight: "[0]",
  position: "relative",
  flex: "[1]",
});

/**
 * Drops what was deleted from the selection. A leaf, because it reads the
 * selection and the hover, which the view does not.
 */
const SelectionCleanup = () => {
  useSelectionCleanup();
  return null;
};

/** The layout of the editor: the bars, the workspace of the mode, and the assistant. */
const EditorViewContent = ({
  hideNetManagementControls,
}: {
  hideNetManagementControls?: "all" | "except-title";
}) => {
  const { registerController } = useCanvasRegistration();

  // Not by part: the mode shows and hides the `Activity`, and that has to
  // happen in the commit that changes the contexts its parts read.
  const { globalMode } = useEditorMode();
  const { toggleAiAssistant } = useEditorActions();
  // Not the running plugin itself, which a streaming chat republishes for
  // every token.
  const hasAssistant = useAssistantChoice().shownId !== undefined;

  const [isEmptyNetPromptDismissed, setEmptyNetPromptDismissed] =
    useState(false);

  // Edit and Actual show the canvas and the panels docked around it.
  const canvasShows = globalMode !== "simulate";

  return (
    <>
      <EditorCommands
        canStartNet={hideNetManagementControls === undefined}
        onToggleAiAssistant={hasAssistant ? toggleAiAssistant : undefined}
      />
      <AssistantCommands />
      <PluginRoots />
      <UserSettings />
      <SelectionCleanup />

      <TopBar hideNetManagementControls={hideNetManagementControls} />

      <Stack direction="row" className={rowContainerStyle}>
        {globalMode === "simulate" && <SimulateViewTabs />}
        <SimulationWorkspace>
          {globalMode === "simulate" ? (
            <SimulateView />
          ) : (
            <div className={canvasContainerStyle}>
              <LeftSideBar />
              <PropertiesPanel />
              <CanvasRegion onControllerChange={registerController} />
              {!isEmptyNetPromptDismissed && (
                <EmptyNetPrompt
                  onDismiss={() => setEmptyNetPromptDismissed(true)}
                />
              )}
              <BottomPanel />
            </div>
          )}
          <Activity mode={canvasShows ? "visible" : "hidden"}>
            <BottomBar hasAiAssistant={hasAssistant} />
          </Activity>
          <SimulationCreationDrawer />
        </SimulationWorkspace>
        <EditorAssistantPanel />
        <EditorResizers canvasShows={canvasShows} />
        <EditorWindows kinds={windowKinds} />
      </Stack>
    </>
  );
};

export const EditorView = ({
  hideNetManagementControls,
}: React.ComponentProps<typeof EditorViewContent>) => (
  <CodeNavigationProvider>
    <PetrinautIconProvider>
      <EditorViewContent
        hideNetManagementControls={hideNetManagementControls}
      />
    </PetrinautIconProvider>
  </CodeNavigationProvider>
);
