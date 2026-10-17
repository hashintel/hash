/**
 * Edit-mode "Specification" tab: what the model is asked to satisfy and what
 * a policy may change — Scenarios, Metrics, Constraints and Policy levers.
 *
 * Scenarios read the net, show their description on hover and open in the
 * properties panel. Metrics read the net and open their drawer in Simulate
 * mode. Constraints and Policy levers are PROTOTYPE rows: the net format has
 * no such objects yet, so a fixed list stands in for them (shapes taken from
 * the DES-227 controller prototype) and their rows do nothing when clicked.
 */

import { use } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { useIsReadOnly } from "../../../../../../react/state/use-is-read-only";
import { PROTOTYPE_CONSTRAINTS } from "../../../../../constants/prototype-constraints";
import { UI_MESSAGES } from "../../../../../constants/ui-messages";
import { usePetrinautPresentation } from "../../../../shared/presentation-context";
import { createFilterableListSubView } from "./filterable-list-sub-view";

import type { SubView } from "../../../../../components/sub-view/types";
import type { SelectionItem } from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

const subtitleStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  fontFamily: "mono",
});

const plainSubtitleStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
});

type SpecificationKind = "scenario" | "metric" | "constraint" | "lever";

interface SpecificationItem {
  id: string;
  name: string;
  kind?: SpecificationKind;
  icon?: ComponentType<{ size: number }>;
  /** Second line under the name: a formula for a constraint, the lever's target. */
  subtitle?: string;
  subtitleMono?: boolean;
  /** Shown on hover: a scenario's description. */
  tooltip?: string;
  children?: SpecificationItem[];
  emptyGroupMessage?: string;
  renderGroupAction?: ComponentType;
}

/** The row's hover card, when it has a description to show. */
const hoverCardFor = (title: string, description: string | undefined) => {
  const text = description?.trim();
  return text ? { title, description: text } : undefined;
};

const ScenarioIcon: ComponentType<{ size: number }> = () => (
  <Icon name="fileLines" size="xs" />
);
const MetricIcon: ComponentType<{ size: number }> = () => (
  <Icon name="chartLine" size="xs" />
);
const ConstraintIcon: ComponentType<{ size: number }> = () => (
  <Icon name="bullseye" size="xs" />
);
const LeverIcon: ComponentType<{ size: number }> = () => (
  <Icon name="sliders" size="xs" />
);

// PROTOTYPE DATA — the same rows for every net. Replace with net-backed
// constraints and levers once the format carries them.
const PROTOTYPE_CONSTRAINT_ITEMS: SpecificationItem[] =
  PROTOTYPE_CONSTRAINTS.map((item) => ({
    id: item.id,
    name: item.name,
    subtitle: item.formula,
    kind: "constraint",
    icon: ConstraintIcon,
  }));

const PROTOTYPE_LEVERS: SpecificationItem[] = [
  {
    id: "proto-lever-production-rate",
    name: "Start production batch",
    subtitle: "Rate · Scheduler",
  },
  {
    id: "proto-lever-maintenance-rate",
    name: "Preventive maintenance",
    subtitle: "Rate · Scheduler",
  },
  {
    id: "proto-lever-production-mix",
    name: "Start production batch",
    subtitle: "Token field · Scheduler",
  },
  {
    id: "proto-lever-supplier-a",
    name: "Order from reliable supplier A",
    subtitle: "Rate · Purchasing",
  },
  {
    id: "proto-lever-supplier-b",
    name: "Order from low-cost supplier B",
    subtitle: "Rate · Purchasing",
  },
].map((item) => ({
  ...item,
  kind: "lever",
  icon: LeverIcon,
  subtitleMono: false,
}));

const AddScenarioAction: React.FC = () => {
  const { navigateTo } = use(EditorContext);
  const isReadOnly = useIsReadOnly();
  return (
    <Button
      aria-label="Add scenario"
      size="xs"
      variant="ghost"
      iconName="plus"
      disabled={isReadOnly}
      tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : "Add scenario"}
      // The create drawer is a creation overlay, so it opens over the edit
      // view; the new scenario then shows in this list.
      onClick={() =>
        navigateTo({ simulateDrawer: { type: "create-scenario" } })
      }
    />
  );
};

const AddMetricAction: React.FC = () => {
  const { navigateTo } = use(EditorContext);
  const isReadOnly = useIsReadOnly();
  return (
    <Button
      aria-label="Add metric"
      size="xs"
      variant="ghost"
      iconName="plus"
      disabled={isReadOnly}
      tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : "Add metric"}
      onClick={() =>
        navigateTo({
          globalMode: "simulate",
          simulateViewMode: "metrics",
          simulateDrawer: { type: "create-metric" },
        })
      }
    />
  );
};

const prototypeAddAction =
  (label: string): React.FC =>
  () => (
    <Button
      aria-label={label}
      size="xs"
      variant="ghost"
      iconName="plus"
      disabled
      tooltip={`${label} — prototype, not wired yet`}
    />
  );

const AddConstraintAction = prototypeAddAction("Add constraint");
const AddLeverAction = prototypeAddAction("Add policy lever");

function useSpecificationItems(): SpecificationItem[] {
  const {
    petriNetDefinition: { scenarios, metrics },
  } = use(SDCPNContext);
  const presentation = usePetrinautPresentation();

  const addAction = (action: ComponentType): ComponentType | undefined =>
    presentation.showMutationActions ? action : undefined;

  return [
    {
      id: "group-scenarios",
      name: "Scenarios",
      emptyGroupMessage: "No scenarios",
      renderGroupAction: addAction(AddScenarioAction),
      children: (scenarios ?? []).map((scenario) => ({
        id: scenario.id,
        name: scenario.name,
        kind: "scenario" as const,
        icon: ScenarioIcon,
        hoverCard: hoverCardFor(scenario.name, scenario.description),
      })),
    },
    {
      id: "group-metrics",
      name: "Metrics",
      emptyGroupMessage: "No metrics",
      renderGroupAction: addAction(AddMetricAction),
      children: (metrics ?? []).map((metric) => ({
        id: metric.id,
        name: metric.name,
        kind: "metric" as const,
        icon: MetricIcon,
        hoverCard: hoverCardFor(metric.name, metric.description),
      })),
    },
    {
      id: "group-constraints",
      name: "Constraints",
      emptyGroupMessage: "No constraints",
      renderGroupAction: addAction(AddConstraintAction),
      children: PROTOTYPE_CONSTRAINT_ITEMS,
    },
    {
      id: "group-levers",
      name: "Policy levers",
      emptyGroupMessage: "No policy levers",
      renderGroupAction: addAction(AddLeverAction),
      children: PROTOTYPE_LEVERS,
    },
  ];
}

/**
 * Scenario and metric rows join the selection and open in the properties
 * panel; the prototype groups do nothing.
 */
function useActivateSpecificationItem(): (item: SpecificationItem) => boolean {
  return (item) => {
    switch (item.kind) {
      case "scenario":
      case "metric":
        return false;
      case "constraint":
      case "lever":
      case undefined:
        return true;
    }
  };
}

// Only scenario and metric rows join the selection. The other kinds keep the
// list's contract with a placeholder that `useActivate` takes before it is
// used.
const getSelectionItem = (item: SpecificationItem): SelectionItem => {
  switch (item.kind) {
    case "scenario":
      return { type: "scenario", id: item.id };
    case "metric":
      return { type: "metric", id: item.id };
    default:
      return { type: "place", id: item.id };
  }
};

export const specificationSubView: SubView = {
  ...createFilterableListSubView<SpecificationItem>({
    id: "specification-list",
    title: "Specification",
    useItems: useSpecificationItems,
    getSelectionItem,
    useActivate: useActivateSpecificationItem,
    renderItem: (item) =>
      item.subtitle ? (
        <div>
          <div>{item.name}</div>
          {item.subtitleMono === false ? (
            <div className={plainSubtitleStyle}>{item.subtitle}</div>
          ) : (
            <pre className={subtitleStyle}>{item.subtitle}</pre>
          )}
        </div>
      ) : (
        item.name
      ),
    emptyMessage: "No specification yet",
  }),
  main: true,
  alwaysShowHeaderAction: true,
};
