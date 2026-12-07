import { use } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { scenarioLabel } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../react/document/sdcpn-context";
import {
  computeBackendOf,
  ExperimentsActionsContext,
} from "../../../../../react/experiments/context";
import { NotificationsContext } from "../../../../../react/notifications/context";
import { useStore } from "../../../../../react/shared/use-store";
import {
  SimulationContext,
  type StochasticRun,
} from "../../../../../react/simulation/context";
import {
  findSimulator,
  SimulatorsContext,
} from "../../../../../react/simulators/context";
import { ToolbarDivider } from "./toolbar-divider";

const progressStyle = css({
  flexShrink: "0",
  fontSize: "[11px]",
  fontVariantNumeric: "tabular-nums",
  color: "neutral.s95",
  whiteSpace: "nowrap",
});

/**
 * How far a Stochastic simulation's runs have come, and the action that
 * lists it under Experiments so that it outlives a reset.
 */
export const StochasticRunStatus: React.FC<{ run: StochasticRun }> = ({
  run,
}) => {
  const progress = useStore(run.experiment.progress);
  const { adoptExperiment } = use(ExperimentsActionsContext);
  const { keepStochasticRun, selectedScenarioId } = use(SimulationContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const { addNotification } = use(NotificationsContext);
  const { registrations } = use(SimulatorsContext);

  const completedRuns = progress?.completedRuns ?? 0;
  // The scenario of the run, or none once the net no longer holds it.
  const scenario =
    petriNetDefinition.scenarios?.find(
      (candidate) => candidate.id === selectedScenarioId,
    ) ?? null;

  const keep = () => {
    const handle = keepStochasticRun();
    if (!handle) {
      return;
    }
    const label = scenario ? scenarioLabel(scenario) : null;
    const name = `${label ?? "No scenario"}, ${run.runCount} runs`;
    adoptExperiment({
      name,
      handle,
      definition: petriNetDefinition,
      scenarioId: scenario?.id ?? null,
      scenarioName: label,
      runCount: run.runCount,
      seed: run.seed,
      clock: run.clock,
      dt: run.samplePeriod,
      maxTime: run.maxTime,
      metricSpecs: run.metricSpecs,
      computeBackend: computeBackendOf(run.simulator.simulatorId),
      simulatorLabel: findSimulator(registrations, run.simulator.simulatorId)
        ?.label,
    });
    addNotification({
      message: `Kept as the experiment "${name}"`,
      tone: "success",
    });
  };

  return (
    <>
      <span
        className={progressStyle}
        aria-label={`${completedRuns} of ${run.runCount} runs complete`}
      >
        {completedRuns.toLocaleString()} of {run.runCount.toLocaleString()} runs
      </span>
      <Button
        size="xs"
        variant="ghost"
        onClick={keep}
        disabled={run.kept}
        tooltip={
          run.kept
            ? "Listed under Simulate › Experiments"
            : "List this simulation under Simulate › Experiments, where it outlives a reset"
        }
      >
        {run.kept ? "Kept" : "Keep as experiment"}
      </Button>
      <ToolbarDivider />
    </>
  );
};
