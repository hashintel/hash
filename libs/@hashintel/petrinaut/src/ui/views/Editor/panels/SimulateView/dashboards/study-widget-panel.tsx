/**
 * The right-hand panel that adds or edits a card of a question-first
 * dashboard: which view it shows, its title, and — for a timeline — which
 * metric it plots. The data is fixed: the dashboard's own study.
 */
import { useState } from "react";

import { Button, Form, Select, TextInput } from "@hashintel/ds-components";
import { cx } from "@hashintel/ds-helpers/css";

import {
  OverlayScrollArea,
  overlayScrollDrawerBodyStyle,
  overlayScrollDrawerViewportStyle,
} from "../../../../../components/overlay-scroll-area";
import { Section, SectionList } from "../../../../../components/section";
import { SimulationPanel } from "../shared/simulation-panel";
import {
  STUDY_VIEW_LABELS,
  studyViewsFor,
  studyWidget,
} from "./study-template";
import { panelFieldLabelStyle } from "./widget-panel";

import type {
  Dashboard,
  DashboardStudy,
  DashboardStudyView,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";

export const StudyWidgetPanel = ({
  dashboard,
  study,
  initial,
  mode,
  onClose,
  onSubmit,
}: {
  dashboard: Dashboard;
  study: DashboardStudy;
  initial: DashboardWidget;
  mode: "create" | "edit";
  onClose: () => void;
  onSubmit: (widget: DashboardWidget) => void;
}) => {
  const [draft, setDraft] = useState<DashboardWidget>(initial);
  const card = draft.study ?? {
    view: studyViewsFor(study.question)[0]!,
    metricId: null,
    histogram: false,
  };
  const viewItems = studyViewsFor(study.question)
    .filter((view) => view !== "rangeChart" || study.range !== null)
    .map((view) => ({ value: view, text: STUDY_VIEW_LABELS[view] }));
  const metricItems = [
    { value: "", text: `${study.objective.label} (objective)` },
    ...study.metrics
      .filter((metric) => metric.id !== study.objective.metricId)
      .map((metric) => ({ value: metric.id, text: metric.label })),
  ];

  const setView = (view: DashboardStudyView) =>
    setDraft((current) => {
      const next = studyWidget({ ...card, view }, current.id);
      const typed =
        current.title.trim() !== "" &&
        current.title !== STUDY_VIEW_LABELS[card.view];
      return { ...next, title: typed ? current.title : next.title };
    });

  return (
    <SimulationPanel
      title={mode === "create" ? "Add card" : "Edit card"}
      layer="creation"
      onClose={onClose}
    >
      <SimulationPanel.Header />
      <SimulationPanel.Body
        withPadding={false}
        scrollable={false}
        className={cx(overlayScrollDrawerBodyStyle, panelFieldLabelStyle)}
      >
        <OverlayScrollArea viewportClassName={overlayScrollDrawerViewportStyle}>
          <SectionList stacked>
            <Section
              stacked
              collapsible
              title="Card"
              tooltip={`Every card reads this dashboard's question: ${
                study.question === "compare"
                  ? `${study.candidates.length} candidates in ${study.scenario?.name ?? "the scenario"}`
                  : `${study.candidates[0]?.name ?? "the candidate"} in ${study.scenarios.length} scenarios`
              } on ${dashboard.name}.`}
            >
              <Form.Field label="View" size="sm">
                <Select
                  required
                  aria-label="Card view"
                  size="sm"
                  value={card.view}
                  items={viewItems}
                  onChange={(view) => setView(view)}
                />
              </Form.Field>
              <Form.Field label="Title" size="sm">
                <TextInput
                  size="sm"
                  value={draft.title}
                  placeholder={STUDY_VIEW_LABELS[card.view]}
                  onChange={(title) =>
                    setDraft((current) => ({ ...current, title }))
                  }
                />
              </Form.Field>
              {card.view === "metricTimeline" ? (
                <Form.Field label="Metric" size="sm">
                  <Select
                    required
                    aria-label="Metric plotted"
                    size="sm"
                    value={card.metricId ?? ""}
                    items={metricItems}
                    onChange={(metricId) =>
                      setDraft((current) => ({
                        ...current,
                        study: { ...card, metricId: metricId || null },
                      }))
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
            onClick={() =>
              onSubmit({
                ...draft,
                study: card,
                title: draft.title.trim() || STUDY_VIEW_LABELS[card.view],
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
