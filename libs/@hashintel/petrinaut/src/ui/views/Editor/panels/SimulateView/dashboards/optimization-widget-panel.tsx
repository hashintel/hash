/**
 * The right-hand panel that adds or edits an optimisation-report widget: its
 * title, which report view it shows, the optimisation experiment it reads,
 * and — for the objective distribution — the baseline it compares against.
 */
import { useState } from "react";

import { Button, Form, Select, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  OverlayScrollArea,
  overlayScrollDrawerBodyStyle,
  overlayScrollDrawerViewportStyle,
} from "../../../../../components/overlay-scroll-area";
import { Section, SectionList } from "../../../../../components/section";
import { SimulationPanel } from "../shared/simulation-panel";
import {
  OPTIMIZATION_VIEW_LABELS,
  OPTIMIZATION_VIEW_ORDER,
  optimizationWidget,
} from "./optimization-template";

import type {
  Dashboard,
  DashboardOptimizationView,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";
import type { DashboardExperimentSource } from "./dashboard-data";

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
});

const VIEW_ITEMS = OPTIMIZATION_VIEW_ORDER.map((view) => ({
  value: view,
  text: OPTIMIZATION_VIEW_LABELS[view],
}));

/** The sources with a study, listed first from the dashboard's own data. */
export const optimizationSourceItems = (
  sources: readonly DashboardExperimentSource[],
  dashboard: Pick<Dashboard, "experimentIds"> | null,
) =>
  [...sources]
    .filter((source) => source.optimization !== null)
    .sort(
      (left, right) =>
        Number(dashboard?.experimentIds.includes(right.id) ?? false) -
        Number(dashboard?.experimentIds.includes(left.id) ?? false),
    )
    .map((source) => ({
      value: source.id,
      text: `${source.name} · ${source.optimization?.trialCount ?? 0} trials`,
    }));

export const baselineSourceItems = (
  sources: readonly DashboardExperimentSource[],
  excludeId: string,
) =>
  sources
    .filter((source) => source.id !== excludeId)
    .map((source) => ({
      value: source.id,
      text: `${source.name} · ${source.runCount} runs`,
    }));

export const OptimizationWidgetPanel = ({
  dashboard,
  sources,
  initial,
  mode,
  onClose,
  onSubmit,
}: {
  dashboard: Dashboard;
  sources: readonly DashboardExperimentSource[];
  initial: DashboardWidget;
  mode: "create" | "edit";
  onClose: () => void;
  onSubmit: (widget: DashboardWidget) => void;
}) => {
  const [draft, setDraft] = useState<DashboardWidget>(initial);
  const optimization = draft.optimization ?? {
    view: "bestConfiguration" as const,
    experimentId: "",
    baselineExperimentId: null,
  };
  const experimentItems = optimizationSourceItems(sources, dashboard);
  const canSubmit = sources.some(
    (source) =>
      source.id === optimization.experimentId && source.optimization !== null,
  );

  const setView = (view: DashboardOptimizationView) =>
    setDraft((current) => {
      const next = optimizationWidget({ ...optimization, view }, current.id);
      // A title the user typed survives a view change; a default one follows it.
      const typed =
        current.title.trim() !== "" &&
        current.title !== OPTIMIZATION_VIEW_LABELS[optimization.view];
      return { ...next, title: typed ? current.title : next.title };
    });

  const setOptimization = (
    patch: Partial<NonNullable<DashboardWidget["optimization"]>>,
  ) =>
    setDraft((current) => ({
      ...current,
      optimization: { ...optimization, ...patch },
    }));

  return (
    <SimulationPanel
      title={mode === "create" ? "Add report widget" : "Edit report widget"}
      layer="creation"
      onClose={onClose}
    >
      <SimulationPanel.Header />
      <SimulationPanel.Body
        withPadding={false}
        scrollable={false}
        className={overlayScrollDrawerBodyStyle}
      >
        <OverlayScrollArea viewportClassName={overlayScrollDrawerViewportStyle}>
          <SectionList>
            <Section title="Widget">
              <Form.Field label="View" size="sm">
                <Select
                  required
                  aria-label="Report view"
                  size="sm"
                  value={optimization.view}
                  items={VIEW_ITEMS}
                  onChange={(view) => setView(view)}
                />
              </Form.Field>
              <Form.Field label="Title" size="sm">
                <TextInput
                  size="sm"
                  value={draft.title}
                  placeholder={OPTIMIZATION_VIEW_LABELS[optimization.view]}
                  onChange={(title) =>
                    setDraft((current) => ({ ...current, title }))
                  }
                />
              </Form.Field>
            </Section>
            <Section
              title="Data"
              tooltip="The optimisation experiment whose study the view reads. The objective distribution also compares the best trial's runs against a baseline experiment."
            >
              <Form.Field label="Optimisation experiment" size="sm">
                <Select
                  aria-label="Optimisation experiment"
                  size="sm"
                  value={optimization.experimentId || null}
                  placeholder="Choose an optimisation experiment"
                  items={experimentItems}
                  onChange={(experimentId) =>
                    setOptimization({
                      experimentId: experimentId ?? "",
                      baselineExperimentId:
                        optimization.baselineExperimentId === experimentId
                          ? null
                          : optimization.baselineExperimentId,
                    })
                  }
                />
              </Form.Field>
              {experimentItems.length === 0 ? (
                <p className={noteStyle}>
                  No experiment in this session ran an optimisation study.
                </p>
              ) : null}
              {optimization.view === "objectiveDistribution" ? (
                <Form.Field label="Baseline experiment (optional)" size="sm">
                  <Select
                    aria-label="Baseline experiment"
                    size="sm"
                    clearable
                    value={optimization.baselineExperimentId}
                    placeholder="None"
                    items={baselineSourceItems(
                      sources,
                      optimization.experimentId,
                    )}
                    onChange={(baselineExperimentId) =>
                      setOptimization({ baselineExperimentId })
                    }
                  />
                </Form.Field>
              ) : null}
            </Section>
          </SectionList>
        </OverlayScrollArea>
      </SimulationPanel.Body>
      <SimulationPanel.Footer
        secondaryActions={
          <Button size="sm" variant="ghost" tone="neutral" onClick={onClose}>
            Cancel
          </Button>
        }
        actions={
          <Button
            size="sm"
            disabled={!canSubmit}
            onClick={() =>
              onSubmit({
                ...draft,
                optimization,
                title:
                  draft.title.trim() ||
                  OPTIMIZATION_VIEW_LABELS[optimization.view],
              })
            }
          >
            {mode === "create" ? "Add" : "Save"}
          </Button>
        }
      />
    </SimulationPanel>
  );
};
