/**
 * @layerRoot ui.preview
 * @role Composes the shared canvas and inspectors into a compact read-only embed
 */

import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "@xyflow/react/dist/style.css";
import "../index.css";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FunctionComponent,
} from "react";

import { Button, Icon, PortalContainerContext } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  type ActualModeContextValue,
  createJsonDocHandle,
  createPetrinaut,
  FIXED_STEP_SIMULATOR_ID,
  type Petrinaut as PetrinautInstance,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { ActualModeContext } from "../../react/host/actual-mode-context";
import { type PetrinautNavigationController } from "../../react/navigation/navigation";
import { PetrinautNavigationProvider } from "../../react/navigation/navigation-provider";
import { NotificationsProvider } from "../../react/notifications/provider";
import {
  PetrinautCanvasProvider,
  PetrinautDocumentProvider,
} from "../../react/petrinaut-provider-layers";
import { SimulationProvider } from "../../react/simulation/provider";
import { SimulatorsProvider } from "../../react/simulators/provider";
import { PetrinautPresentationProvider } from "../presentation/presentation-provider";
import { OverlayHost } from "../shared/overlay-host";
import { SDCPNView } from "../views/SDCPN/sdcpn-view";
import { PetrinautIconProvider } from "../views/shared/icon-provider";
import {
  createPreviewNavigationAdapter,
  type PetrinautPreviewNavigationState,
} from "./navigation-adapter";
import { PreviewActualModeTimeline } from "./preview-actual-mode-timeline";
import { PreviewNetNavigation } from "./preview-net-navigation";
import {
  PreviewSimulationConfiguration,
  PreviewSimulationPlaybackControls,
} from "./preview-quick-simulation-controls";
import { PreviewPropertiesPanel } from "./properties-panel";
import {
  createPreviewSimulationCompiler,
  resolvePreviewPlaybackOptions,
  type PetrinautPreviewQuickSimulation,
  validatePreviewQuickSimulation,
} from "./quick-simulation";

import type { NetManagement } from "../../react/host/net-management-context";

const noop = () => {};

const previewRootStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  width: "full",
  height: "full",
  minWidth: "0",
  minHeight: "0",
  overflow: "hidden",
  backgroundColor: "neutral.s25",
  color: "neutral.fg.body",
  // A drag on an embed pans the canvas or draws a selection box, so a text
  // highlight is always accidental. A field that still takes typing keeps its
  // own selection; a disabled one carries a value to read, not to edit.
  //
  // Blink ignores `user-select` inside a form control either way, so this
  // governs only the engines that honour it.
  userSelect: "none",
  "& :is(input, textarea):enabled": {
    userSelect: "text",
  },
});

// The editor's top bar at embed height: the same flat 1px outline, padding
// rhythm, and title weight, with no shadow.
const previewHeaderStyle = css({
  position: "relative",
  zIndex: "sticky",
  display: "flex",
  alignItems: "center",
  gap: "[12px]",
  height: "12",
  flexShrink: "0",
  boxSizing: "border-box",
  paddingX: "[16px]",
  backgroundColor: "neutral.s00",
  outlineWidth: "[1px]",
  outlineStyle: "solid",
  outlineColor: "neutral.s40",
});

const previewTitleStyle = css({
  flex: "1",
  minWidth: "0",
  marginX: "2",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.fg.heading",
});

// The link keeps its icon at every width; the word goes first when the header
// runs short of room, the way the Quick Simulation label does.
const fullViewLabelStyle = css({
  "@media (max-width: 480px)": {
    display: "none",
  },
});

// The canvas and the docked inspector share the row; narrow viewports stack
// the inspector under the canvas instead.
const previewMainStyle = css({
  position: "relative",
  display: "flex",
  flex: "1",
  minWidth: "0",
  minHeight: "0",
  "@media (max-width: 640px)": {
    flexDirection: "column",
  },
});

const previewCanvasStyle = css({
  position: "relative",
  flex: "1",
  minWidth: "0",
  minHeight: "0",
});

export type PetrinautPreviewProps = {
  /** The immutable model snapshot to display. */
  definition: SDCPN;
  /**
   * Stable identity for the in-memory document created by Preview. Any id
   * that is not a UUID is converted to one with `toPetrinautId`.
   */
  documentId?: string;
  title?: string;
  /**
   * Whether to draw the header, with the net selector, the title, Quick
   * Simulation's settings and Full view. A host that draws its own controls
   * over the canvas can turn it off, and pick the net through `navigation`.
   * Defaults to `true`.
   */
  header?: boolean;
  /**
   * Where the same model can be read at full size. Given one, Preview offers a
   * link to it in the header, opened in a new tab so an embed on someone
   * else's page never navigates the page around it.
   */
  fullViewUrl?: string;
  /**
   * Optional host-owned navigation. The host may project this state into any
   * router; Preview itself does not depend on a router implementation.
   */
  navigation?: PetrinautNavigationController<PetrinautPreviewNavigationState>;
  /**
   * Optional build-time artifacts and bounded controls for running the
   * model's named scenarios without mounting Petrinaut's language tooling.
   */
  quickSimulation?: PetrinautPreviewQuickSimulation;
  /**
   * An execution from outside Petrinaut to show on the model, as the editor's
   * Actual mode does. Preview opens in Actual mode, showing the latest frame
   * under a timeline that can scrub back through it. Not combined with
   * `quickSimulation`.
   */
  actualMode?: Extract<ActualModeContextValue, { available: true }>;
};

/**
 * Compact, read-only Petrinaut surface intended for an iframe embed.
 *
 * The component creates a history-free read-only document and renders the
 * exact same {@link SDCPNView} as the editor. It intentionally mounts neither
 * Monaco/LSP nor experiments, optimizations, or AI. Hosts may opt into a
 * bounded Quick Simulation surface by supplying precompiled artifacts.
 */
export const PetrinautPreview: FunctionComponent<PetrinautPreviewProps> = ({
  actualMode,
  definition,
  documentId,
  fullViewUrl,
  header = true,
  navigation,
  quickSimulation,
  title = "Petrinaut model",
}) => {
  const generatedDocumentId = useId();
  const portalContainerRef = useRef<HTMLDivElement>(null);
  const hasQuickSimulation = quickSimulation !== undefined;
  if (hasQuickSimulation && actualMode) {
    throw new Error(
      "PetrinautPreview takes either `quickSimulation` or `actualMode`, not both",
    );
  }
  const mode = actualMode ? "actual" : hasQuickSimulation ? "simulate" : "edit";
  // `useMemo` for the handle and the instance: one per model is a
  // requirement, not an optimisation left to the compiler.
  const handle = useMemo(
    () =>
      createJsonDocHandle({
        id: documentId ?? `petrinaut-preview-${generatedDocumentId}`,
        initial: definition,
        capabilities: { readonly: true },
        historyLimit: 0,
      }),
    [definition, documentId, generatedDocumentId],
  );
  if (quickSimulation) {
    // The handle holds the definition with its ids converted, which is what
    // the precompiled scenarios are keyed by.
    validatePreviewQuickSimulation(handle.doc() ?? definition, quickSimulation);
  }
  const instance = useMemo<PetrinautInstance>(
    () => createPetrinaut({ document: handle, readonly: true }),
    [handle],
  );
  const hirArtifacts = quickSimulation?.hirArtifacts;
  const scenarioHirById = quickSimulation?.scenarioHirById;
  // `useMemo`: SimulationProvider's lowering effect keys on the compiler's
  // functions, so one compiler per set of artifacts is a requirement.
  const simulationCompiler = useMemo(
    () =>
      hirArtifacts && scenarioHirById
        ? createPreviewSimulationCompiler({ hirArtifacts, scenarioHirById })
        : undefined,
    [hirArtifacts, scenarioHirById],
  );

  useEffect(() => () => instance.dispose(), [instance]);

  /**
   * `handle` is rebuilt whenever the host swaps the model, while `handle.id`
   * stays the host's own, so handle identity is what marks a swap. Counting
   * swaps gives the document a key that changes with the model: the providers
   * below remount, and the simulation built from the previous net is disposed
   * instead of staying applied to the new one.
   */
  const [handleAtLastSwap, setHandleAtLastSwap] = useState(handle);
  const [modelGeneration, setModelGeneration] = useState(0);
  if (handleAtLastSwap !== handle) {
    setHandleAtLastSwap(handle);
    setModelGeneration((generation) => generation + 1);
  }

  const navigationAdapter = navigation
    ? createPreviewNavigationAdapter(navigation, mode)
    : undefined;
  const allowedPlaybackSpeeds = quickSimulation?.allowedPlaybackSpeeds;
  const defaultPlaybackSpeed = quickSimulation?.defaultPlaybackSpeed;
  const playbackOptions = hasQuickSimulation
    ? resolvePreviewPlaybackOptions({
        allowedPlaybackSpeeds,
        defaultPlaybackSpeed,
      })
    : undefined;
  const netManagement: NetManagement = {
    title,
    setTitle: noop,
    existingNets: [],
    createNewNet: noop,
    loadPetriNet: noop,
  };
  const documentKey = `${handle.id}:${modelGeneration}`;

  /**
   * The simulation and playback providers read their initial configuration
   * once, on mount, and the document id does not change when a host swaps the
   * run settings in place. Keying on the settings themselves is what makes
   * such a swap take, instead of leaving the previous dt, horizon and speed
   * running against the same net.
   */
  const runSettingsKey = [
    handle.id,
    quickSimulation?.dt ?? "",
    quickSimulation?.maxTime ?? "",
    playbackOptions?.defaultPlaybackSpeed ?? "",
  ].join(":");

  const canvas = (
    <PetrinautCanvasProvider
      key={runSettingsKey}
      initialPlaybackSpeed={playbackOptions?.defaultPlaybackSpeed}
    >
      <div className={cx(previewRootStyle, "petrinaut-root")}>
        {header && (
          <header className={previewHeaderStyle}>
            <PreviewNetNavigation />
            <span className={previewTitleStyle} title={title}>
              {title}
            </span>
            {quickSimulation && (
              <PreviewSimulationConfiguration
                parameterBounds={quickSimulation.parameterBounds}
              />
            )}
            {fullViewUrl !== undefined && (
              <Button
                href={fullViewUrl}
                target="_blank"
                size="xs"
                variant="ghost"
                suffix={<Icon name="externalLink" size="xs" />}
                tooltip="Open this model at full size in a new tab"
                aria-label="Open full view"
              >
                <span className={fullViewLabelStyle}>Full view</span>
              </Button>
            )}
          </header>
        )}
        <main className={previewMainStyle}>
          <div className={previewCanvasStyle}>
            <SDCPNView />
            {quickSimulation && (
              <PreviewSimulationPlaybackControls
                allowedPlaybackSpeeds={playbackOptions?.allowedPlaybackSpeeds}
              />
            )}
            {actualMode && <PreviewActualModeTimeline />}
          </div>
          <PreviewPropertiesPanel />
        </main>
        <OverlayHost ref={portalContainerRef} />
      </div>
    </PetrinautCanvasProvider>
  );

  const preview = (
    <PortalContainerContext value={portalContainerRef}>
      <PetrinautDocumentProvider
        key={documentKey}
        instance={instance}
        netManagement={netManagement}
      >
        <PetrinautIconProvider>
          <PetrinautNavigationProvider
            controller={navigationAdapter}
            initialState={{
              mode,
              simulateView: "scenarios",
            }}
            key={handle.id}
          >
            <PetrinautPresentationProvider profile="preview">
              {quickSimulation && simulationCompiler ? (
                <NotificationsProvider>
                  <SimulatorsProvider
                    key={runSettingsKey}
                    runWorkerFactory={quickSimulation.workerFactory}
                    defaultSelections={{
                      quick: {
                        simulatorId: FIXED_STEP_SIMULATOR_ID,
                        ...(quickSimulation.dt === undefined
                          ? {}
                          : { parameters: { dt: quickSimulation.dt } }),
                      },
                    }}
                  >
                    <SimulationProvider
                      compiler={simulationCompiler}
                      initialConfiguration={{
                        maxTime: quickSimulation.maxTime,
                      }}
                      requireScenario
                    >
                      {canvas}
                    </SimulationProvider>
                  </SimulatorsProvider>
                </NotificationsProvider>
              ) : (
                canvas
              )}
            </PetrinautPresentationProvider>
          </PetrinautNavigationProvider>
        </PetrinautIconProvider>
      </PetrinautDocumentProvider>
    </PortalContainerContext>
  );

  return actualMode ? (
    <ActualModeContext value={actualMode}>{preview}</ActualModeContext>
  ) : (
    preview
  );
};
