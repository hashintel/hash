import { use } from "react";

import { EditorContext } from "../../../react/state/editor-context";
import { SDCPNContext } from "../../../react/state/sdcpn-context";
import { usePanelTarget } from "../../../react/state/use-selection";
import { useReturnToExperiment } from "./panels/SimulateView/experiments/experiment-setups";
import { MetricFormBody } from "./panels/SimulateView/metrics/metric-form";
import {
  useViewMetric,
  ViewMetricFooter,
} from "./panels/SimulateView/metrics/view-metric-drawer";
import { ViewScenarioContent } from "./panels/SimulateView/scenarios/view-scenario-drawer";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "./panels/SimulateView/shared/simulation-panel";

import type { Metric, PanelTarget } from "@hashintel/petrinaut-core";

/**
 * Whether the selection is one scenario or metric: those open in the
 * specification panel below, so the properties panel leaves them alone.
 */
export const isSpecificationTarget = (target: PanelTarget): boolean =>
  target.kind === "single" &&
  (target.item.type === "scenario" || target.item.type === "metric");

/** The metric drawer's form in the simulation panel's body and footer. */
const MetricPanelContent = ({
  metric,
  onClose,
}: {
  metric: Metric;
  onClose: () => void;
}) => {
  const { form, metricSessionId, handleDelete } = useViewMetric(
    metric,
    onClose,
  );

  return (
    <>
      <SimulationPanel.Body>
        <MetricFormBody form={form} metricSessionId={metricSessionId} />
      </SimulationPanel.Body>
      <ViewMetricFooter
        form={form}
        metricSessionId={metricSessionId}
        onDelete={handleDelete}
        onClose={onClose}
        Shell={SimulationPanel.Footer}
      />
    </>
  );
};

/**
 * A scenario or metric selected from the edit view's Specification list
 * opens here: a simulation panel like "Create an experiment", the full
 * height of the workspace beside the canvas, with the same form Simulate's
 * drawer shows for it. Closing, saving or deleting clears the selection. A
 * create overlay opened on top hides it the way it hides any resource panel.
 */
export const SpecificationPanel = () => {
  const target = usePanelTarget();
  const { clearSelection } = use(EditorContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const { pendingReturn, returnTo } = useReturnToExperiment();

  const item = target.kind === "single" ? target.item : null;
  const scenario =
    item?.type === "scenario"
      ? (petriNetDefinition.scenarios ?? []).find(
          (candidate) => candidate.id === item.id,
        )
      : undefined;
  const metric =
    item?.type === "metric"
      ? (petriNetDefinition.metrics ?? []).find(
          (candidate) => candidate.id === item.id,
        )
      : undefined;

  // A scenario opened by the experiment drawer's "Edit scenario" closes
  // back into that drawer; one opened from the Specification list clears
  // the selection.
  const closeScenario =
    scenario && pendingReturn?.editingScenarioId === scenario.id
      ? () => returnTo(scenario.id)
      : clearSelection;

  return (
    <SimulationPanelPresence>
      {scenario ? (
        <SimulationPanel title={scenario.name} onClose={closeScenario}>
          <SimulationPanel.Header />
          <ViewScenarioContent
            key={scenario.id}
            scenario={scenario}
            onClose={closeScenario}
          />
        </SimulationPanel>
      ) : metric ? (
        <SimulationPanel title={metric.name} onClose={clearSelection}>
          <SimulationPanel.Header />
          <MetricPanelContent
            key={metric.id}
            metric={metric}
            onClose={clearSelection}
          />
        </SimulationPanel>
      ) : null}
    </SimulationPanelPresence>
  );
};
