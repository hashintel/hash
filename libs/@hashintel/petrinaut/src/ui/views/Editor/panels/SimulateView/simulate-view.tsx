import { use } from "react";

import { SegmentedControl } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  EditorContext,
  type SimulateViewMode,
} from "../../../../../react/state/editor-context";
import { DashboardsView } from "./dashboards/dashboards-view";
import { ExperimentsView } from "./experiments/experiments-view";
import { MetricsView } from "./metrics/metrics-view";
import { ScenariosView } from "./scenarios/scenarios-view";

import type { SegmentedControlItem } from "@hashintel/ds-components";
import type { ComponentType } from "react";

// -- Layout styles -------------------------------------------------------------

const containerStyle = css({
  display: "flex",
  flexDirection: "row",
  width: "full",
  height: "full",
  backgroundColor: "neutral.s00",
});

const sidebarStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[2px]",
  padding: "[12px]",
  backgroundColor: "neutral.s00",
  borderRightWidth: "[1px]",
  borderRightStyle: "solid",
  borderRightColor: "neutral.s40",
  flexShrink: 0,
});

// -- Mode options --------------------------------------------------------------

const modeOptions: SegmentedControlItem<SimulateViewMode>[] = [
  {
    value: "experiments",
    iconName: "flask",
    tooltip: "Experiments",
    tooltipOptions: { position: "right" },
  },
  {
    value: "dashboards",
    iconName: "grid",
    tooltip: "Dashboard",
    tooltipOptions: { position: "right" },
  },
  {
    value: "scenarios",
    iconName: "layer",
    tooltip: "Scenarios",
    tooltipOptions: { position: "right" },
  },
  {
    value: "metrics",
    iconName: "chartBarSimple",
    tooltip: "Metrics",
    tooltipOptions: { position: "right" },
  },
];

const views = {
  experiments: ExperimentsView,
  dashboards: DashboardsView,
  scenarios: ScenariosView,
  metrics: MetricsView,
} satisfies Record<SimulateViewMode, ComponentType>;

// Sections no longer shown in Simulate: metrics are reached from the
// experiment set-up, scenarios from the edit view's Specification list. A
// location that still names them lands on Experiments.
const hiddenModes = new Set<SimulateViewMode>(["metrics", "scenarios"]);

// -- Component -----------------------------------------------------------------

export const SimulateViewTabs = () => {
  const { simulateViewMode: mode, setSimulateViewMode: setMode } =
    use(EditorContext);
  const visibleModeOptions = modeOptions.filter(
    (option) => !hiddenModes.has(option.value),
  );
  const visibleMode = hiddenModes.has(mode) ? "experiments" : mode;
  return (
    <nav aria-label="Simulation views" className={sidebarStyle}>
      <SegmentedControl
        value={visibleMode}
        items={visibleModeOptions}
        onChange={setMode}
        layout="vertical"
        size="sm"
      />
    </nav>
  );
};

export const SimulateView = () => {
  const { simulateViewMode: mode } = use(EditorContext);
  const ActiveView = views[hiddenModes.has(mode) ? "experiments" : mode];
  return (
    <div className={containerStyle}>
      <ActiveView />
    </div>
  );
};
