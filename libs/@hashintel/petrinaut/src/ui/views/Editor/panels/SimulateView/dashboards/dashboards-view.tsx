/**
 * The Dashboard view under Simulate: a list of dashboards, a panel to create
 * one, and the open dashboard's widget grid with its add/edit widget panel.
 */
import { use, useMemo, useRef, useState } from "react";

import { Button, Chip, Icon, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  type Dashboard,
  DashboardsContext,
  type DashboardWidget,
} from "../../../../../../react/dashboards/context";
import { ExperimentsContext } from "../../../../../../react/experiments/context";
import { useElementSize } from "../../../../../../react/hooks/use-element-size";
import { OptimizationsContext } from "../../../../../../react/optimizations/context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { Table, type TableColumn } from "../../../../../components/table";
import { placeCountRange } from "../experiments/experiment-scenario-run";
import { ExperimentSetupsContext } from "../experiments/experiment-setups";
import { SimulateSubviewFrame } from "../simulate-subview-frame";
import { CreateDashboardPanel } from "./create-dashboard-panel";
import {
  type DashboardConfigChange,
  type DashboardExperimentSource,
  experimentToSource,
} from "./dashboard-data";
import { DashboardWidgetCard } from "./dashboard-widget-card";
import {
  optimizationViewRows,
  optimizationWidget,
} from "./optimization-template";
import { OptimizationWidgetPanel } from "./optimization-widget-panel";
import { buildSampleExperiments } from "./sample-experiments";
import { bestCell, studyCells } from "./study-data";
import {
  describeAlignment,
  describeConditions,
  FixedChips,
} from "./study-setup";
import { studyViewRows, studyViewsFor, studyWidget } from "./study-template";
import { StudyWidgetPanel } from "./study-widget-panel";
import { newWidgetDraft, WidgetPanel } from "./widget-panel";

// -- Data ------------------------------------------------------------------------

/** The initial states an experiment's set-up changed from its scenario, by place name. */
const initialStateChangesOf = (
  overrides: Readonly<Record<string, Parameters<typeof placeCountRange>[0]>>,
  placeName: (placeId: string) => string,
): DashboardConfigChange[] =>
  Object.entries(overrides).map(([placeId, place]) => {
    const range = placeCountRange(place);
    return {
      label: placeName(placeId),
      detail: range
        ? `count searched ${range.min} to ${range.max}`
        : "set in the experiment",
    };
  });

/** Session experiments (with the study each drove, if any) followed by the built-in samples. */
const useDashboardExperimentSources = (): DashboardExperimentSource[] => {
  const { experiments } = use(ExperimentsContext);
  const { setups } = use(ExperimentSetupsContext);
  const { optimizations } = use(OptimizationsContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const samples = useMemo(
    () => buildSampleExperiments(petriNetDefinition),
    [petriNetDefinition],
  );
  return useMemo(
    () => [
      ...experiments.map((experiment) =>
        experimentToSource(
          experiment,
          optimizations.find(
            (study) => study.origin.experimentId === experiment.id,
          ) ?? null,
          initialStateChangesOf(
            setups.get(experiment.id)?.initialPlaceOverrides ?? {},
            (placeId) =>
              (experiment.definition ?? petriNetDefinition).places.find(
                (place) => place.id === placeId,
              )?.name ?? placeId,
          ),
        ),
      ),
      ...samples,
    ],
    [experiments, optimizations, samples, setups, petriNetDefinition],
  );
};

// -- Styles ----------------------------------------------------------------------

const headerTitleGroupStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
});

const headerNameStyle = css({
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  // Keeps the start of the name readable when the actions crowd the header.
  minWidth: "[112px]",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  // A button never breaks inside its label; it moves to the next row whole.
  "& button": { whiteSpace: "nowrap" },
});

const pageStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "4",
  padding: "5",
  minHeight: "full",
});

const infoStripStyle = css({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "4",
  flexWrap: "wrap",
});

const descriptionStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
  maxWidth: "[720px]",
  lineHeight: "[1.45]",
});

const chipRowStyle = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "1.5",
});

const chipRowLabelStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  marginRight: "1",
});

const WIDGET_ROW_HEIGHT = 150;
/** Below this grid width the 4 columns become 2. */
const WIDE_GRID_MIN_WIDTH = 1040;

const gridStyle = css({
  display: "grid",
  gap: "4",
  alignItems: "stretch",
  gridAutoFlow: "row dense",
});

/**
 * Columns a widget spans on a 4-column grid: a chart takes half or all of
 * the row, a number card a quarter or half. On the 2-column grid everything
 * halves, so a half-width chart fills the row.
 */
const columnSpan = (widget: DashboardWidget, columns: 2 | 4): number => {
  const base = widget.kind === "number" && !widget.optimization ? 1 : 2;
  const span = base * widget.span;
  return columns === 2 ? Math.max(1, Math.round(span / 2)) : span;
};

/**
 * Configuration cards size to their content and sit above the chart grid, so
 * expanding a Set-up pushes the charts down instead of leaving reserved space.
 */
const isConfigurationWidget = (widget: DashboardWidget): boolean =>
  widget.optimization?.view === "bestConfiguration" ||
  widget.optimization?.view === "comparisonConfiguration" ||
  widget.study?.view === "candidateConfiguration";

/** Grid rows a widget spans: a number card 1, a chart 2, a report view as it needs. */
const rowSpan = (widget: DashboardWidget): number =>
  widget.study
    ? studyViewRows(widget.study.view)
    : widget.optimization
      ? optimizationViewRows(
          widget.optimization.view,
          widget.optimization.baselineExperimentId !== null,
        )
      : widget.kind === "number"
        ? 1
        : 2;

const emptyStateStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "3",
  flex: "[1]",
  minHeight: "[320px]",
  padding: "8",
  borderRadius: "xl",
  border: "[1px dashed {colors.neutral.bd.subtle}]",
  color: "neutral.s90",
  textAlign: "center",
  "& h3": {
    textStyle: "base",
    fontWeight: "semibold",
    color: "neutral.s120",
  },
  "& p": { textStyle: "sm", maxWidth: "[420px]", lineHeight: "[1.45]" },
});

// -- List ----------------------------------------------------------------------

const formatDate = (timestamp: number): string =>
  new Date(timestamp).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const QUESTION_LABELS = {
  compare: "Compare values",
  stress: "Stress-test values",
} as const;

const dashboardColumns = [
  {
    id: "name",
    header: "Name",
    minWidth: 220,
    flex: "1 1 220px",
    render: (dashboard) => dashboard.name,
  },
  {
    id: "question",
    header: "Question",
    width: 150,
    tone: "subtle",
    render: (dashboard) =>
      dashboard.study ? QUESTION_LABELS[dashboard.study.question] : "Blank",
  },
  {
    id: "description",
    header: "Description",
    minWidth: 200,
    flex: "2 1 200px",
    tone: "subtle",
    render: (dashboard) => dashboard.description || "—",
  },
  {
    id: "experiments",
    header: "Experiment data",
    width: 156,
    tone: "subtle",
    render: (dashboard) =>
      `${dashboard.experimentIds.length} experiment${dashboard.experimentIds.length === 1 ? "" : "s"}`,
  },
  {
    id: "widgets",
    header: "Widgets",
    width: 120,
    tone: "subtle",
    render: (dashboard) => dashboard.widgets.length,
  },
  {
    id: "created",
    header: "Created",
    width: 140,
    tone: "subtle",
    render: (dashboard) => formatDate(dashboard.createdAt),
  },
] satisfies readonly TableColumn<Dashboard>[];

const DashboardList = ({
  sources,
}: {
  sources: readonly DashboardExperimentSource[];
}) => {
  const { petriNetDefinition, title: netTitle } = use(SDCPNContext);
  const {
    dashboards,
    createDashboard,
    setOpenDashboardId,
    pendingCreate,
    clearPendingCreate,
  } = use(DashboardsContext);
  const [creating, setCreating] = useState(false);
  // "Save and create dashboard" on an experiment arrives here with the
  // experiment to add; the panel opens with it already in Experiment data.
  const open = creating || pendingCreate !== null;
  const close = () => {
    setCreating(false);
    clearPendingCreate();
  };

  return (
    <SimulateSubviewFrame
      title="Dashboard"
      action={
        <Button
          variant="solid"
          tone="neutral"
          size="sm"
          prefix={<Icon name="plus" size="sm" />}
          onClick={() => setCreating(true)}
        >
          Add dashboard
        </Button>
      }
    >
      <Table
        columns={dashboardColumns}
        emptyLabel="No dashboards yet"
        getRowId={(dashboard) => dashboard.id}
        rows={dashboards}
        selectedRowId={null}
        onRowSelect={(dashboard) => setOpenDashboardId(dashboard.id)}
      />
      {open ? (
        <CreateDashboardPanel
          sources={sources}
          scenarios={petriNetDefinition.scenarios ?? []}
          metrics={petriNetDefinition.metrics ?? []}
          netTitle={netTitle || "Untitled net"}
          initialExperimentIds={pendingCreate?.experimentIds}
          preset={pendingCreate?.preset}
          onClose={close}
          onCreate={(input) => {
            const id = createDashboard(input);
            close();
            setOpenDashboardId(id);
          }}
        />
      ) : null}
    </SimulateSubviewFrame>
  );
};

// -- Open dashboard ----------------------------------------------------------

type WidgetPanelState =
  | { type: "closed" }
  | { type: "create"; draft: DashboardWidget }
  | { type: "edit"; draft: DashboardWidget };

const DashboardPage = ({
  dashboard,
  sources,
}: {
  dashboard: Dashboard;
  sources: readonly DashboardExperimentSource[];
}) => {
  const {
    setOpenDashboardId,
    updateDashboard,
    deleteDashboard,
    addWidget,
    updateWidget,
    removeWidget,
    requestCreateDashboard,
  } = use(DashboardsContext);
  const study = dashboard.study ?? null;
  // PROTOTYPE: the study's results are generated, not simulated.
  const cells = useMemo(() => (study ? studyCells(study) : []), [study]);
  const winner = study ? bestCell(study, cells) : null;
  const [panel, setPanel] = useState<WidgetPanelState>({ type: "closed" });
  const gridRef = useRef<HTMLDivElement>(null);
  const gridSize = useElementSize(gridRef, { debounce: 50 });
  const columns: 2 | 4 =
    gridSize && gridSize.width < WIDE_GRID_MIN_WIDTH ? 2 : 4;

  const openCreate = () =>
    setPanel({ type: "create", draft: newWidgetDraft(dashboard, sources) });
  // A report widget starts on the dashboard's first optimisation experiment.
  const reportSource =
    dashboard.experimentIds
      .map((id) => sources.find((candidate) => candidate.id === id))
      .find((source) => source?.optimization) ??
    sources.find((source) => source.optimization !== null) ??
    null;
  const openCreateReport = () =>
    setPanel({
      type: "create",
      draft: optimizationWidget({
        view: "bestConfiguration",
        experimentId: reportSource?.id ?? "",
        baselineExperimentId: null,
      }),
    });
  const openCreateStudyCard = () => {
    if (!study) {
      return;
    }
    setPanel({
      type: "create",
      draft: studyWidget({
        view: studyViewsFor(study.question)[0]!,
        metricId: null,
        histogram: false,
      }),
    });
  };
  const addWidgetItems = [
    ...(study
      ? [
          {
            id: "study",
            text: "Card from this dashboard's question",
            description:
              "Objective bars, results table, values, a metric over time",
            onClick: openCreateStudyCard,
          },
        ]
      : []),
    {
      id: "chart",
      text: "Chart or number card",
      description: "A metric per axis, aggregated over runs and time",
      onClick: openCreate,
    },
    {
      id: "report",
      text: "Optimisation report view",
      description:
        "Best configuration, objective distribution, importance or a surface",
      onClick: openCreateReport,
    },
  ];

  const toggleExperiment = (id: string) => {
    const included = dashboard.experimentIds.includes(id);
    updateDashboard(dashboard.id, {
      experimentIds: included
        ? dashboard.experimentIds.filter((existing) => existing !== id)
        : [...dashboard.experimentIds, id],
    });
  };

  const members = dashboard.experimentIds.map((id) => ({
    id,
    source: sources.find((candidate) => candidate.id === id) ?? null,
  }));

  // The question the user asks next, pre-filled from this dashboard's answer.
  const nextStep =
    study === null
      ? null
      : study.question === "compare"
        ? {
            label: "Stress-test the winner",
            tooltip:
              winner === null
                ? "No candidate passes every constraint yet."
                : `Run "${winner.candidate.name}" across every scenario.`,
            disabled: winner === null || study.scenario === null,
            onClick: () => {
              if (winner === null || study.scenario === null) {
                return;
              }
              setOpenDashboardId(null);
              // Every scenario ticked: the stress test asks how the winner
              // fares beyond the scenario it won in.
              requestCreateDashboard(dashboard.experimentIds, {
                question: "stress",
                candidates: [winner.candidate.source],
                objective: study.objective,
                constraints: study.constraints,
                metricIds: study.metrics.map((metric) => metric.id),
                leverIds: study.levers.map((lever) => lever.identifier),
              });
            },
          }
        : {
            label: "Find values for these scenarios",
            tooltip: `Compare candidates against "${study.candidates[0]?.name ?? "the tested values"}" in one of these scenarios.`,
            disabled: study.candidates.length === 0,
            onClick: () => {
              const candidate = study.candidates[0];
              if (!candidate) {
                return;
              }
              setOpenDashboardId(null);
              requestCreateDashboard(dashboard.experimentIds, {
                question: "compare",
                candidates: [candidate.source],
                objective: study.objective,
                constraints: study.constraints,
                metricIds: study.metrics.map((metric) => metric.id),
                leverIds: study.levers.map((lever) => lever.identifier),
                scenarioId: study.scenarios[0]?.id ?? null,
              });
            },
          };

  const fixedRows =
    study === null
      ? []
      : [
          study.question === "compare"
            ? { label: "Scenario", value: study.scenario?.name ?? "—" }
            : { label: "Values", value: study.candidates[0]?.name ?? "—" },
          ...(study.conditions.length > 0
            ? [
                {
                  label: "Conditions",
                  value: describeConditions(study.question, study.conditions),
                },
              ]
            : []),
          {
            label: "Run settings",
            value: describeAlignment(study.alignment, sources),
          },
          { label: "Net version", value: study.netTitle },
        ];

  return (
    <SimulateSubviewFrame
      title={
        <div className={headerTitleGroupStyle}>
          <Button
            iconName="arrowLeft"
            variant="ghost"
            size="xs"
            aria-label="Back to dashboards"
            tooltip="Back to dashboards"
            onClick={() => setOpenDashboardId(null)}
          />
          <span className={headerNameStyle}>{dashboard.name}</span>
        </div>
      }
      action={
        <div className={headerActionsStyle}>
          {nextStep ? (
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              prefix={<Icon name="arrowRight" size="sm" />}
              disabled={nextStep.disabled}
              tooltip={nextStep.tooltip}
              onClick={nextStep.onClick}
            >
              {nextStep.label}
            </Button>
          ) : null}
          <Menu
            position="bottom-end"
            trigger={
              <Button
                variant="subtle"
                tone="neutral"
                size="sm"
                prefix={<Icon name="flask" size="sm" />}
              >
                Experiment data
              </Button>
            }
            items={sources.map((source) => ({
              id: source.id,
              text: source.name,
              description: `${source.runCount} runs${source.isSample ? " · sample data" : ""}`,
              selected: dashboard.experimentIds.includes(source.id),
              onClick: () => toggleExperiment(source.id),
            }))}
          />
          <Menu
            position="bottom-end"
            trigger={
              <Button
                iconName="ellipsis"
                variant="ghost"
                size="sm"
                aria-label="Dashboard options"
              />
            }
            items={[
              {
                id: "delete",
                text: "Delete dashboard",
                icon: "trash",
                tone: "error",
                onClick: () => deleteDashboard(dashboard.id),
              },
            ]}
          />
          <Menu
            position="bottom-end"
            trigger={
              <Button
                variant="solid"
                tone="neutral"
                size="sm"
                prefix={<Icon name="plus" size="sm" />}
              >
                Add widget
              </Button>
            }
            items={addWidgetItems}
          />
        </div>
      }
    >
      <div className={pageStyle}>
        <div className={infoStripStyle}>
          {dashboard.description ? (
            <p className={descriptionStyle}>{dashboard.description}</p>
          ) : (
            <span />
          )}
          {study ? (
            <div className={chipRowStyle} data-held-fixed>
              <span className={chipRowLabelStyle}>
                {study.question === "compare"
                  ? `Varies: ${study.candidates.length} candidates`
                  : `Varies: ${study.scenarios.length} scenarios${study.range ? " + 1 range" : ""}`}
              </span>
              <span className={chipRowLabelStyle}>Held fixed</span>
              <FixedChips rows={fixedRows} />
            </div>
          ) : null}
          <div className={chipRowStyle}>
            <span className={chipRowLabelStyle}>Experiment data</span>
            {members.length === 0 ? (
              <Chip variant="soft" color="grey">
                None
              </Chip>
            ) : (
              members.map(({ id, source }) => (
                <Chip
                  key={id}
                  variant="soft"
                  color={source ? (source.isSample ? "grey" : "blue") : "red"}
                >
                  {source?.name ?? "Unavailable"}
                </Chip>
              ))
            )}
          </div>
        </div>

        {dashboard.widgets.length === 0 ? (
          <div className={emptyStateStyle}>
            <Icon name="grid" size="lg" />
            <h3>This dashboard is empty</h3>
            <p>
              Add a chart (line, scatter, bar, histogram, heatmap) or a number
              card. Each widget picks a metric per axis and how to aggregate
              over runs and over time.
            </p>
            <Menu
              position="bottom"
              trigger={
                <Button size="sm" prefix={<Icon name="plus" size="sm" />}>
                  Add widget
                </Button>
              }
              items={addWidgetItems}
            />
          </div>
        ) : (
          <div
            ref={gridRef}
            className={css({
              display: "flex",
              flexDirection: "column",
              gap: "4",
            })}
          >
            {dashboard.widgets.some(isConfigurationWidget) ? (
              <div
                className={gridStyle}
                style={{
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  gridAutoRows: "auto",
                  alignItems: "start",
                }}
              >
                {dashboard.widgets
                  .filter(isConfigurationWidget)
                  .map((widget) => (
                    <div
                      key={widget.id}
                      style={{
                        gridColumn: `span ${columnSpan(widget, columns)}`,
                        minWidth: 0,
                        display: "flex",
                      }}
                    >
                      <DashboardWidgetCard
                        widget={widget}
                        dashboard={dashboard}
                        sources={sources}
                        onChange={(next) => updateWidget(dashboard.id, next)}
                        onEdit={() => setPanel({ type: "edit", draft: widget })}
                        onRemove={() => removeWidget(dashboard.id, widget.id)}
                      />
                    </div>
                  ))}
              </div>
            ) : null}
            <div
              className={gridStyle}
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                gridAutoRows: `${WIDGET_ROW_HEIGHT}px`,
              }}
            >
              {dashboard.widgets
                .filter((widget) => !isConfigurationWidget(widget))
                .map((widget) => (
                  <div
                    key={widget.id}
                    style={{
                      gridColumn: `span ${columnSpan(widget, columns)}`,
                      gridRow: `span ${rowSpan(widget)}`,
                      minWidth: 0,
                      minHeight: 0,
                      display: "flex",
                    }}
                  >
                    <DashboardWidgetCard
                      widget={widget}
                      dashboard={dashboard}
                      sources={sources}
                      onChange={(next) => updateWidget(dashboard.id, next)}
                      onEdit={() => setPanel({ type: "edit", draft: widget })}
                      onRemove={() => removeWidget(dashboard.id, widget.id)}
                    />
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {panel.type !== "closed" && panel.draft.study && study ? (
        <StudyWidgetPanel
          key={panel.draft.id}
          dashboard={dashboard}
          study={study}
          initial={panel.draft}
          mode={panel.type}
          onClose={() => setPanel({ type: "closed" })}
          onSubmit={(widget) => {
            if (panel.type === "create") {
              addWidget(dashboard.id, widget);
            } else {
              updateWidget(dashboard.id, widget);
            }
            setPanel({ type: "closed" });
          }}
        />
      ) : null}
      {panel.type !== "closed" &&
      !panel.draft.study &&
      panel.draft.optimization ? (
        <OptimizationWidgetPanel
          key={panel.draft.id}
          dashboard={dashboard}
          sources={sources}
          initial={panel.draft}
          mode={panel.type}
          onClose={() => setPanel({ type: "closed" })}
          onSubmit={(widget) => {
            if (panel.type === "create") {
              addWidget(dashboard.id, widget);
            } else {
              updateWidget(dashboard.id, widget);
            }
            setPanel({ type: "closed" });
          }}
        />
      ) : null}
      {panel.type !== "closed" &&
      !panel.draft.study &&
      !panel.draft.optimization ? (
        <WidgetPanel
          key={panel.draft.id}
          dashboard={dashboard}
          sources={sources}
          initial={panel.draft}
          mode={panel.type}
          onClose={() => setPanel({ type: "closed" })}
          onSubmit={(widget) => {
            if (panel.type === "create") {
              addWidget(dashboard.id, widget);
            } else {
              updateWidget(dashboard.id, widget);
            }
            setPanel({ type: "closed" });
          }}
        />
      ) : null}
    </SimulateSubviewFrame>
  );
};

// -- View -------------------------------------------------------------------------

export const DashboardsView = () => {
  const { dashboards, openDashboardId } = use(DashboardsContext);
  const sources = useDashboardExperimentSources();
  const open =
    openDashboardId === null
      ? null
      : (dashboards.find((dashboard) => dashboard.id === openDashboardId) ??
        null);

  return open ? (
    <DashboardPage dashboard={open} sources={sources} />
  ) : (
    <DashboardList sources={sources} />
  );
};
