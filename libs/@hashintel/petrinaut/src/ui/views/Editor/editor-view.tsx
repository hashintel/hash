/**
 * @layerRoot ui.views.editor
 * @role Arranges the panels, toolbars and dialogs around the canvas
 */

import { Activity, use, useState } from "react";

import { type MenuItem } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  calculateGraphLayout,
  generatePetrinautId,
  inlineImports,
  layoutNodeDimensions,
  type DocumentFormat,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import {
  assemblyPlant,
  bicycleAssembly,
  cafeQueue,
  deploymentPipelineSDCPN,
  dronePatrol,
  emergencyDepartment,
  orderFulfilment,
  parcelSortingLine,
  paymentProcessing,
  planetsAndSatellites,
  probabilisticSatellitesSDCPN,
  productionMachines,
  satellitesWithAttraction,
  sirMassActionModel,
  sirModel,
  supplyChainWithDisruption,
  supplyChainProfit,
  trafficCorridor,
  vaccinationCampaign,
  wheelTruing,
  windFarmMaintenance,
} from "@hashintel/petrinaut-core/examples";

import { usePetrinautCommands } from "../../../react";
import { ActualModeContext } from "../../../react/actual-mode-context";
import { usePetrinautNavigation } from "../../../react/navigation";
import { CompositionContext } from "../../../react/state/composition-context";
import { EditorContext } from "../../../react/state/editor-context";
import { SDCPNContext } from "../../../react/state/sdcpn-context";
import { useComposesOnly } from "../../../react/state/use-composes-only";
import { useIsReadOnly } from "../../../react/state/use-is-read-only";
import { useSelectionCleanup } from "../../../react/state/use-selection-cleanup";
import { UserSettingsContext } from "../../../react/state/user-settings-context";
import { Box } from "../../components/box";
import { Stack } from "../../components/stack";
import { ExperimentalIconProvider } from "../../experimental-icons";
import { exportSDCPN } from "../../file-io/export-sdcpn";
import { exportTikZ } from "../../file-io/export-tikz";
import { importSDCPN } from "../../file-io/import-sdcpn";
import { KeyboardShortcut } from "../../keyboard-shortcut";
import { CodeNavigationProvider } from "../../monaco/code-navigation";
import { useCanvasRegistration } from "../../plugins/plugin-editor";
import { PluginRoots } from "../../plugins/plugin-outlets";
import { usePluginOverlay } from "../../plugins/plugins-provider";
import { NotebookView } from "../Notebook/notebook-view";
import { SDCPNView } from "../SDCPN/sdcpn-view";
import { AiCtaModal } from "./components/ai-cta-modal";
import { BottomBar } from "./components/BottomBar/bottom-bar";
import { ImportErrorDialog } from "./components/import-error-dialog";
import { TopBar } from "./components/TopBar/top-bar";
import { applyAutoLayoutAndFrame } from "./editor-view/apply-auto-layout-and-frame";
import { EditViewSelector } from "./editor-view/edit-view-selector";
import {
  AssistantCommands,
  EditorAssistantPanel,
  useEditorAssistant,
} from "./editor-view/editor-assistant";
import { emptyPetriNetDefinition } from "./editor-view/empty-petri-net-definition";
import { UserSettings } from "./editor-view/user-settings";
import { BottomPanel } from "./panels/BottomPanel/panel";
import { LeftSideBar } from "./panels/LeftSideBar/panel";
import { PropertiesPanel } from "./panels/PropertiesPanel/panel";
import {
  SimulateView,
  SimulateViewTabs,
} from "./panels/SimulateView/simulate-view";
import { SimulationWorkspace } from "./shared/simulation-workspace";
import { SimulationCreationDrawer } from "./simulation-creation-drawer";
import { autoLayoutShortcut, EditorCommands } from "./use-editor-commands";

import type { PetrinautSlots } from "../../types/petrinaut-slots";

/** The examples built from components, offered while Net Components is on. */
const componentExamples = [
  parcelSortingLine,
  orderFulfilment,
  emergencyDepartment,
  trafficCorridor,
  assemblyPlant,
  paymentProcessing,
  windFarmMaintenance,
];

const relativeTimeFormat = new Intl.RelativeTimeFormat("en", {
  numeric: "auto",
});

const formatRelativeTime = (isoTimestamp: string): string => {
  const diffMs = Date.now() - new Date(isoTimestamp).getTime();
  const diffSecs = Math.round(diffMs / 1_000);
  const diffMins = Math.round(diffMs / 60_000);
  const diffHours = Math.round(diffMs / 3_600_000);
  const diffDays = Math.round(diffMs / 86_400_000);

  if (diffSecs < 60) {
    return relativeTimeFormat.format(-diffSecs, "second");
  } else if (diffMins < 60) {
    return relativeTimeFormat.format(-diffMins, "minute");
  } else if (diffHours < 24) {
    return relativeTimeFormat.format(-diffHours, "hour");
  } else if (diffDays < 30) {
    return relativeTimeFormat.format(-diffDays, "day");
  }
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(new Date(isoTimestamp));
};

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

const workspaceStyle = css({
  position: "relative",
  "--edit-view-selector-width": "[160px]",
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minWidth: "[0]",
  minHeight: "[0]",
});

// `white-space` inherits down to the item text, whose `overflow: hidden;
// text-overflow: ellipsis` only elides on a non-wrapping line. `&&` outranks
// the menu's own max-height class, which ties on specificity.
const openSubmenuStyle = css({
  whiteSpace: "nowrap",
  "&&": {
    maxWidth: "[min(600px, 70vw)]",
    maxHeight: "[min(800px, 80vh, var(--available-height, 100vh))]",
  },
});

const editViewSelectorSpaceStyle = css({
  width: "[var(--edit-view-selector-width)]",
  flexShrink: "0",
});

const isEmptySDCPN = (sdcpn: SDCPN) =>
  sdcpn.places.length === 0 &&
  sdcpn.transitions.length === 0 &&
  sdcpn.types.length === 0 &&
  sdcpn.parameters.length === 0 &&
  sdcpn.differentialEquations.length === 0;

/**
 * EditorView is responsible for the overall editor UI layout and controls.
 * It relies on sdcpn-store and editor-store for state, and uses SDCPNView for visualization.
 */
const EditorViewContent = ({
  hideNetManagementControls,
  slots,
  titleEditable,
}: {
  /**
   * See {@link TopBar} for the full semantics.
   */
  hideNetManagementControls?: "all" | "except-title";
  slots?: PetrinautSlots;
  titleEditable: boolean;
}) => {
  const showNetManagementMenuItems = hideNetManagementControls === undefined;
  const navigation = usePetrinautNavigation();
  // Auto-layout moves nodes, which a read-only net rejects, so the menu would
  // otherwise offer an item that silently does nothing.
  const isReadOnly = useIsReadOnly();
  // Get data from sdcpn-store
  const {
    createNewNet,
    existingNets,
    loadPetriNet,
    petriNetDefinition,
    petriNetId,
    title,
    setTitle,
    extensions,
  } = use(SDCPNContext);
  const { libraries } = use(CompositionContext);
  const { applyAutoLayout } = usePetrinautCommands();
  const {
    frameSceneAfterRender,
    registerController,
    requestFrameOnNextRegistration,
  } = useCanvasRegistration();
  const runAutoLayoutAndFrame = () =>
    applyAutoLayoutAndFrame({ applyAutoLayout, frameSceneAfterRender });

  // Get editor context
  const {
    globalMode,
    editViewMode,
    isAiAssistantOpen,
    navigateTo,
    setGlobalMode,
    editionMode,
    setEditionMode,
    cursorMode,
    setCursorMode,
    clearSelection,
    setAiAssistantOpen,
    setAiAssistantCollapsed,
    isBottomPanelOpen,
    bottomPanelHeight,
  } = use(EditorContext);
  const actualMode = use(ActualModeContext);
  const composesOnly = useComposesOnly();
  const assistant = useEditorAssistant();

  const [isAiCtaDismissed, setIsAiCtaDismissed] = useState(false);
  const [aiAssistantFocusRequest, setAiAssistantFocusRequest] = useState(0);

  const { enableExperimentalIconPack, showAnimations } =
    use(UserSettingsContext);
  // A plugin covering the canvas, such as a tour, holds back the prompt.
  const pluginOverlay = usePluginOverlay();

  const toggleAiAssistant = () => {
    if (isAiAssistantOpen) {
      setAiAssistantOpen(false);
      return;
    }
    setAiAssistantCollapsed(false);
    setAiAssistantOpen(true);
    setAiAssistantFocusRequest((request) => request + 1);
  };

  const [importError, setImportError] = useState<string | null>(null);

  // Clean up stale selections when items are deleted
  useSelectionCleanup();

  function handleCreateEmpty() {
    createNewNet({
      title: "Untitled",
      petriNetDefinition: emptyPetriNetDefinition,
    });
    clearSelection();
  }

  function handleExport(format: DocumentFormat) {
    exportSDCPN({ petriNetDefinition, title, format });
  }

  function handleExportWithoutVisualInfo(format: DocumentFormat) {
    exportSDCPN({ petriNetDefinition, title, removeVisualInfo: true, format });
  }

  /** The document with what it takes from its libraries made its own, so it reads without them. */
  function handleExportInlined(format: DocumentFormat) {
    exportSDCPN({
      petriNetDefinition: inlineImports(
        petriNetDefinition,
        libraries,
        generatePetrinautId,
      ),
      title,
      format,
    });
  }

  function handleExportTikZ() {
    exportTikZ({ petriNetDefinition, title });
  }

  function handleRunningExperimentClick(experimentId: string) {
    navigateTo({
      globalMode: "simulate",
      simulateViewMode: "experiments",
      simulateDrawer: { type: "view-experiment", experimentId },
    });
  }

  async function handleImport() {
    const result = await importSDCPN();
    if (!result) {
      return; // User cancelled file picker
    }

    if (!result.ok) {
      setImportError(result.error);
      return;
    }

    const { sdcpn: loadedSDCPN, hadMissingPositions } = result;
    let sdcpnToLoad = loadedSDCPN;

    // If any nodes were missing positions, run ELK layout BEFORE creating the net.
    // We must do this before createNewNet because after createNewNet triggers a
    // re-render, the mutatePetriNetDefinition closure would be stale.
    if (hadMissingPositions) {
      const positions = await calculateGraphLayout(
        sdcpnToLoad,
        layoutNodeDimensions,
      );

      if (Object.keys(positions).length > 0) {
        sdcpnToLoad = {
          ...sdcpnToLoad,
          places: sdcpnToLoad.places.map((place) => {
            const position = positions[place.id];
            return position
              ? { ...place, x: position.x, y: position.y }
              : place;
          }),
          transitions: sdcpnToLoad.transitions.map((transition) => {
            const position = positions[transition.id];
            return position
              ? { ...transition, x: position.x, y: position.y }
              : transition;
          }),
        };
      }
    }

    if (hadMissingPositions) {
      requestFrameOnNextRegistration();
    }
    createNewNet({
      title: loadedSDCPN.title,
      petriNetDefinition: sdcpnToLoad,
    });
    clearSelection();
  }

  const menuItems: MenuItem[] = [
    ...(showNetManagementMenuItems
      ? [{ id: "new", text: "New", onClick: handleCreateEmpty }]
      : []),
    ...(showNetManagementMenuItems && existingNets.length > 0
      ? [
          {
            id: "open",
            text: "Open",
            menuClassName: openSubmenuStyle,
            subItems: existingNets.map((net) => ({
              id: `open-${net.netId}`,
              text: net.title,
              suffix: formatRelativeTime(net.lastUpdated),
              onClick: () => {
                loadPetriNet(net.netId);
                clearSelection();
              },
            })),
          },
        ]
      : []),
    {
      id: "export",
      text: "Export",
      subItems: [
        {
          id: "export-yaml",
          text: "YAML",
          onClick: () => handleExport("yaml"),
        },
        {
          id: "export-yaml-without-visuals",
          text: "YAML without visual info",
          onClick: () => handleExportWithoutVisualInfo("yaml"),
        },
        {
          id: "export-json",
          text: "JSON",
          onClick: () => handleExport("json"),
        },
        {
          id: "export-json-without-visuals",
          text: "JSON without visual info",
          onClick: () => handleExportWithoutVisualInfo("json"),
        },
        // Offered where there is something to inline.
        ...((petriNetDefinition.imports ?? []).length > 0
          ? [
              {
                id: "export-yaml-inlined",
                text: "YAML with imports inlined",
                onClick: () => handleExportInlined("yaml"),
              },
              {
                id: "export-json-inlined",
                text: "JSON with imports inlined",
                onClick: () => handleExportInlined("json"),
              },
            ]
          : []),
        {
          id: "export-tikz",
          text: "TikZ",
          onClick: handleExportTikZ,
        },
      ],
    },
    ...(showNetManagementMenuItems
      ? [
          {
            id: "import",
            text: "Import",
            onClick: handleImport,
          },
        ]
      : []),
    ...(isReadOnly
      ? []
      : [
          {
            id: "layout",
            text: "Layout",
            suffix: <KeyboardShortcut shortcut={autoLayoutShortcut} inMenu />,
            onClick: () => {
              void runAutoLayoutAndFrame();
            },
          },
        ]),
    ...(showNetManagementMenuItems
      ? [
          {
            id: "load-example",
            text: "Load example",
            subItems: [
              {
                id: "load-example-sir-model",
                text: "SIR Model",
                onClick: () => {
                  createNewNet(sirModel);
                  clearSelection();
                },
              },
              {
                id: "load-example-sir-mass-action",
                text: "SIR Mass-Action Model",
                onClick: () => {
                  createNewNet(sirMassActionModel);
                  clearSelection();
                },
              },
              {
                id: "load-example-cafe-queue",
                text: "Café Queue",
                onClick: () => {
                  createNewNet(cafeQueue);
                  clearSelection();
                },
              },
              {
                id: "load-example-drone-patrol",
                text: "Drone Patrol",
                onClick: () => {
                  createNewNet(dronePatrol);
                  clearSelection();
                },
              },
              {
                id: "load-example-deployment-pipeline",
                text: "Deployment Pipeline",
                onClick: () => {
                  createNewNet(deploymentPipelineSDCPN);
                  clearSelection();
                },
              },
              {
                id: "load-example-production-machines",
                text: "Production with Machine Failure",
                onClick: () => {
                  createNewNet(productionMachines);
                  clearSelection();
                },
              },
              {
                id: "load-example-supply-chain-stochastic",
                text: "Supply Chain with Disruption",
                onClick: () => {
                  createNewNet(supplyChainWithDisruption);
                  clearSelection();
                },
              },
              {
                id: "load-example-probabilistic-satellites",
                text: "Probabilistic Satellite Launcher",
                onClick: () => {
                  createNewNet(probabilisticSatellitesSDCPN);
                  clearSelection();
                },
              },
              {
                id: "load-example-satellites-attraction",
                text: "Satellites with Attraction",
                onClick: () => {
                  createNewNet(satellitesWithAttraction);
                  clearSelection();
                },
              },
              {
                id: "load-example-planets-and-satellites",
                text: "Planets and Satellites",
                onClick: () => {
                  createNewNet(planetsAndSatellites);
                  clearSelection();
                },
              },
              {
                id: "load-example-supply-chain-profit",
                text: "Supply Chain Profit",
                onClick: () => {
                  createNewNet(supplyChainProfit);
                  clearSelection();
                },
              },
              {
                id: "load-example-vaccination-campaign",
                text: "Vaccination Campaign",
                onClick: () => {
                  createNewNet(vaccinationCampaign);
                  clearSelection();
                },
              },
              {
                id: "load-example-bicycle-assembly",
                text: "Bicycle Assembly",
                onClick: () => {
                  createNewNet(bicycleAssembly);
                  clearSelection();
                },
              },
              {
                id: "load-example-wheel-truing",
                text: "Wheel Truing",
                onClick: () => {
                  createNewNet(wheelTruing);
                  clearSelection();
                },
              },
              // Loading one of these without components would strip it bare.
              ...(extensions.components ? componentExamples : []).map(
                (example) => ({
                  id: `load-example-${example.title.toLowerCase().replaceAll(" ", "-")}`,
                  text: example.title,
                  onClick: () => {
                    createNewNet(example);
                    clearSelection();
                  },
                }),
              ),
            ],
          },
        ]
      : []),
    {
      id: "user-settings",
      text: "User settings",
      suffix: <KeyboardShortcut shortcut="mod+," inMenu />,
      onClick: () =>
        navigation.navigate(
          { overlay: { type: "user-settings", section: "general" } },
          { cause: "user", action: "overlay" },
        ),
    },
    {
      id: "docs",
      text: "Docs",
      onClick: () => {
        window.open(
          "https://github.com/hashintel/hash/tree/main/libs/%40hashintel/petrinaut/docs",
          "_blank",
          "noopener,noreferrer",
        );
      },
    },
  ];

  // The empty-net prompt hands its message to the plugin assistant's
  // `onPrompt`.
  const showEmptyAiHero =
    assistant.onPrompt !== undefined &&
    !isAiAssistantOpen &&
    !isAiCtaDismissed &&
    !pluginOverlay &&
    isEmptySDCPN(petriNetDefinition);

  return (
    <ExperimentalIconProvider
      enabled={enableExperimentalIconPack}
      motion={showAnimations ? "auto" : "none"}
    >
      <EditorCommands
        applyAutoLayoutAndFrame={runAutoLayoutAndFrame}
        onNewNet={showNetManagementMenuItems ? handleCreateEmpty : undefined}
        onToggleAiAssistant={
          assistant.hasAssistant ? toggleAiAssistant : undefined
        }
      />
      <AssistantCommands />
      <PluginRoots />
      <UserSettings settingsLabs={slots?.settingsLabs} />
      <ImportErrorDialog
        open={importError !== null}
        onOpenChange={({ open }) => {
          if (!open) {
            setImportError(null);
          }
        }}
        errorMessage={importError ?? ""}
        onCreateEmpty={handleCreateEmpty}
      />

      {/* Top Bar - always visible */}
      <TopBar
        actualModeAvailable={actualMode.available}
        menuItems={menuItems}
        title={title}
        onTitleChange={setTitle}
        titleEditable={titleEditable}
        hideNetManagementControls={hideNetManagementControls}
        mode={globalMode}
        onModeChange={setGlobalMode}
        onRunningExperimentClick={(experiment) =>
          handleRunningExperimentClick(experiment.id)
        }
      />

      <Stack direction="row" className={rowContainerStyle}>
        {globalMode === "simulate" && <SimulateViewTabs />}
        <SimulationWorkspace>
          {globalMode === "simulate" ? (
            <SimulateView />
          ) : (
            <div className={workspaceStyle}>
              {globalMode === "edit" && !composesOnly && <EditViewSelector />}
              <Activity
                mode={
                  globalMode === "actual" || editViewMode === "canvas"
                    ? "visible"
                    : "hidden"
                }
              >
                <Box className={canvasContainerStyle}>
                  {/* Left Sidebar - Tools and content panels */}
                  <LeftSideBar />

                  {/* Properties Panel - Right Side */}
                  <PropertiesPanel />

                  {/* SDCPN Visualization */}
                  <SDCPNView onControllerChange={registerController} />

                  {showEmptyAiHero && (
                    <AiCtaModal
                      bottomClearance={
                        isBottomPanelOpen ? bottomPanelHeight : 0
                      }
                      onDismiss={() => setIsAiCtaDismissed(true)}
                      onSubmit={(message) => {
                        setAiAssistantOpen(true);
                        assistant.onPrompt?.(message);
                      }}
                    />
                  )}

                  {/* Bottom Panel */}
                  <BottomPanel />
                </Box>
              </Activity>
              <Activity
                mode={
                  globalMode === "edit" && editViewMode === "definitions"
                    ? "visible"
                    : "hidden"
                }
              >
                <NotebookView
                  key={petriNetId ?? "no-net"}
                  toolbarStart={
                    <div aria-hidden className={editViewSelectorSpaceStyle} />
                  }
                />
              </Activity>
            </div>
          )}
          <Activity
            mode={
              globalMode === "actual" ||
              (globalMode === "edit" && editViewMode === "canvas")
                ? "visible"
                : "hidden"
            }
          >
            <BottomBar
              mode={globalMode}
              editionMode={editionMode}
              onEditionModeChange={setEditionMode}
              cursorMode={cursorMode}
              onCursorModeChange={setCursorMode}
              hasAiAssistant={assistant.hasAssistant}
            />
          </Activity>
          <SimulationCreationDrawer />
        </SimulationWorkspace>
        {assistant.plugin && (
          <EditorAssistantPanel
            plugin={assistant.plugin}
            petriNetId={petriNetId}
            focusRequest={aiAssistantFocusRequest}
          />
        )}
      </Stack>
    </ExperimentalIconProvider>
  );
};

export const EditorView = (
  props: React.ComponentProps<typeof EditorViewContent>,
) => (
  <CodeNavigationProvider>
    <EditorViewContent {...props} />
  </CodeNavigationProvider>
);
