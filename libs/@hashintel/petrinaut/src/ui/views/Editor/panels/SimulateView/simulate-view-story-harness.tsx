/**
 * The harness behind the SimulateView stories that run real simulations: the
 * provider stack around a real example model, and a sweep created with its
 * study once the stack is mounted, as the Create Experiment drawer's Optimize
 * does.
 */
import { use, useEffect, useRef } from "react";

import { PortalContainerContext } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  entityLabel,
  type PetrinautOptimizationDirection,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import {
  SDCPNContext,
  type SDCPNContextValue,
  useSDCPNState,
} from "../../../../../react/document/sdcpn-context";
import { modelMetricCode } from "../../../../../react/experiments/model-metric-code";
import { ExperimentsProvider } from "../../../../../react/experiments/provider";
import {
  NetManagementContext,
  type NetManagement,
} from "../../../../../react/host/net-management-context";
import { LanguageClientStoryProvider } from "../../../../../react/lsp/language-client-story-provider";
import { PetrinautNavigationProvider } from "../../../../../react/navigation/navigation-provider";
import { NotificationsProvider } from "../../../../../react/notifications/provider";
import { PetrinautOptimizationContext } from "../../../../../react/optimizations/connected-optimizer-context";
import { OptimizationsProvider } from "../../../../../react/optimizations/provider";
import { useLatest } from "../../../../../react/shared/use-latest";
import { SimulatorsProvider } from "../../../../../react/simulators/provider";
import { UserSettingsProvider } from "../../../../../react/state/user-settings-provider";
import { MonacoProvider } from "../../../../monaco/provider";
import { SimulationWorkspace } from "../../shared/simulation-workspace";
import { useCreateOptimizedExperiment } from "./experiments/create/create-optimized-experiment";
import { FakeEditorProvider } from "./experiments/experiments-story-provider";
import { SimulateView, SimulateViewTabs } from "./simulate-view";
import { SimulationCreationDrawer } from "./simulation-creation-drawer";

import type {
  CreateExperimentInput,
  ExperimentComputeBackend,
} from "../../../../../react/experiments/context";
import type { PetrinautConnectedOptimization } from "@hashintel/petrinaut-core/optimization";
import type { PropsWithChildren } from "react";

export type StoryExample = {
  title: string;
  petriNetDefinition: SDCPN;
};

const rootStyle = css({
  display: "flex",
  position: "relative",
  width: "full",
  height: "[100vh]",
  overflow: "hidden",
  backgroundColor: "neutral.s00",
});

// Covers the story, so presses fall through to it — but the portalled
// surfaces themselves are this layer's children and have to stay clickable.
const portalContainerStyle = css({
  position: "absolute",
  inset: "[0]",
  zIndex: "modal",
  pointerEvents: "none",
  "& > *": {
    pointerEvents: "auto",
  },
});

const createSdcpnContextValue = ({
  petriNetDefinition,
  title,
}: StoryExample): SDCPNContextValue => ({
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  petriNetId: `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-story-net`,
  petriNetDefinition,
  readonly: false,
  getItemType: (id) => {
    if (petriNetDefinition.places.some((place) => place.id === id)) {
      return "place";
    }
    if (
      petriNetDefinition.transitions.some((transition) => transition.id === id)
    ) {
      return "transition";
    }
    if (petriNetDefinition.types.some((type) => type.id === id)) {
      return "type";
    }
    if (
      petriNetDefinition.differentialEquations.some(
        (differentialEquation) => differentialEquation.id === id,
      )
    ) {
      return "differentialEquation";
    }
    if (
      petriNetDefinition.parameters.some((parameter) => parameter.id === id)
    ) {
      return "parameter";
    }
    return null;
  },
});

/**
 * The full-height stage every SimulateView story renders into: the view, its
 * creation drawer, and the layer portalled surfaces mount in.
 */
export const SimulateViewStoryStage = ({ children }: PropsWithChildren) => {
  const portalContainerRef = useRef<HTMLDivElement>(null);

  return (
    <PortalContainerContext value={portalContainerRef}>
      <div className={`${rootStyle} petrinaut-root`}>
        <div ref={portalContainerRef} className={portalContainerStyle} />
        <SimulateViewTabs />
        <SimulationWorkspace>
          <SimulateView />
          <SimulationCreationDrawer />
          {children}
        </SimulationWorkspace>
      </div>
    </PortalContainerContext>
  );
};

/**
 * SimulateView over a real example model with the real experiments and
 * optimizations providers, so the stories run simulations for real. Children
 * mount inside the providers; `optimization` is the host's optimizer.
 */
export const RunnableSimulateViewStory = ({
  example,
  optimization,
  children,
}: PropsWithChildren<{
  example: StoryExample;
  optimization: PetrinautConnectedOptimization;
}>) => {
  const sdcpnContextValue = createSdcpnContextValue(example);
  // The title is the host's, so it is not in the document context.
  const netManagement: NetManagement = {
    title: example.title,
    existingNets: [],
    createNewNet: () => {},
    loadPetriNet: () => {},
  };

  return (
    <PetrinautOptimizationContext value={optimization}>
      <NetManagementContext value={netManagement}>
        <SDCPNContext value={sdcpnContextValue}>
          <PetrinautNavigationProvider
            initialState={{ mode: "simulate", simulateView: "experiments" }}
          >
            <LanguageClientStoryProvider>
              <MonacoProvider>
                <NotificationsProvider>
                  <UserSettingsProvider>
                    <FakeEditorProvider>
                      <SimulatorsProvider>
                        <ExperimentsProvider>
                          <OptimizationsProvider>
                            <SimulateViewStoryStage>
                              {children}
                            </SimulateViewStoryStage>
                          </OptimizationsProvider>
                        </ExperimentsProvider>
                      </SimulatorsProvider>
                    </FakeEditorProvider>
                  </UserSettingsProvider>
                </NotificationsProvider>
              </MonacoProvider>
            </LanguageClientStoryProvider>
          </PetrinautNavigationProvider>
        </SDCPNContext>
      </NetManagementContext>
    </PetrinautOptimizationContext>
  );
};

/** The interval one scenario parameter is swept over. */
type AutoSweepRange = { min: number; max: number };

/**
 * A sweep and the study that drives it, described by the names in the
 * example's definition; unlisted scenario parameters stay fixed at their
 * defaults.
 */
export type AutoSweepStudyDescription = {
  scenarioName: string;
  name: string;
  /** Optimizer steps: one sweep point each. */
  steps: number;
  /** The sweep's run budget per point; a step computes the ladder's first rung of it. */
  runCount: number;
  dt: number;
  maxTime: number;
  sweep: Readonly<Record<string, AutoSweepRange>>;
  objective: {
    metricName: string;
    direction: PetrinautOptimizationDirection;
  };
};

const findByName = <T extends { name: string }>(
  kind: string,
  candidates: readonly T[] | undefined,
  name: string,
): T => {
  const match = candidates?.find((candidate) => candidate.name === name);
  if (!match) {
    const known = (candidates ?? [])
      .map((candidate) => `"${candidate.name}"`)
      .join(", ");
    throw new Error(
      `Unknown ${kind} "${name}"; the example defines ${known || "none"}`,
    );
  }
  return match;
};

/** The id the sweep's objective metric runs under. */
const AUTO_SWEEP_OBJECTIVE_ID = "objective";

/** Resolves a description against the example, as the create form would. */
const buildAutoSweepExperimentInput = (
  { petriNetDefinition }: StoryExample,
  study: AutoSweepStudyDescription,
  computeBackend: ExperimentComputeBackend,
): CreateExperimentInput => {
  const scenario = findByName(
    "scenario",
    petriNetDefinition.scenarios,
    study.scenarioName,
  );
  const metric = findByName(
    "metric",
    petriNetDefinition.metrics,
    study.objective.metricName,
  );
  const identifiers = scenario.scenarioParameters.map(
    (parameter) => parameter.name,
  );
  for (const identifier of Object.keys(study.sweep)) {
    if (!identifiers.includes(identifier)) {
      throw new Error(
        `Scenario "${scenario.name}" has no parameter "${identifier}"; it defines ${identifiers.join(", ")}`,
      );
    }
  }
  return {
    name: study.name,
    scenarioId: scenario.id,
    scenarioParameterValues: Object.fromEntries(
      scenario.scenarioParameters.map((parameter) => {
        const range = study.sweep[parameter.name];
        return [
          parameter.name,
          range === undefined
            ? { mode: "fixed", value: String(parameter.default) }
            : { mode: "range", min: range.min, max: range.max },
        ];
      }),
    ),
    runCount: study.runCount,
    seed: Math.floor(Math.random() * 1_000_000),
    dt: study.dt,
    maxTime: study.maxTime,
    metricSpecs: [
      {
        kind: "expression",
        id: AUTO_SWEEP_OBJECTIVE_ID,
        label: entityLabel(metric),
        code: modelMetricCode(petriNetDefinition, metric.id),
        sampleRuns: "all",
        runOutput: { type: "distribution" },
      },
    ],
    computeBackend,
  };
};

/**
 * Creates the described sweep once through the enclosing providers with the
 * study that drives it, and selects it so its drawer opens already
 * optimizing — the Create Experiment drawer's Optimize, without the form.
 * Renders nothing.
 */
export const AutoSweepStudy = ({
  study,
  computeBackend = "cpu",
}: {
  study: AutoSweepStudyDescription;
  computeBackend?: ExperimentComputeBackend;
}) => {
  const petriNetDefinition = useSDCPNState(
    (document) => document.petriNetDefinition,
  );
  const { title } = use(NetManagementContext);
  const createOptimizedExperiment = useCreateOptimizedExperiment();
  const startRef = useLatest(() =>
    createOptimizedExperiment(
      buildAutoSweepExperimentInput(
        { title, petriNetDefinition },
        study,
        computeBackend,
      ),
      {
        metricId: AUTO_SWEEP_OBJECTIVE_ID,
        direction: study.objective.direction,
        steps: study.steps,
      },
    ),
  );
  const startedRef = useRef(false);

  useEffect(() => {
    // The language client provider re-parents its children once the client
    // lands, which remounts everything below it in the same task. A start
    // deferred by a tick is cleared with the first tree and runs in the one
    // that stays, so the sweep is created once and its selection survives.
    const timer = window.setTimeout(() => {
      if (startedRef.current) {
        return;
      }
      startedRef.current = true;
      void startRef.current();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [startRef]);

  return null;
};
