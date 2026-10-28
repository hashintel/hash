/**
 * The right-hand panel that adds or edits a dashboard widget: chart type,
 * title, and per axis the metric (or time), the aggregation over runs and
 * the aggregation over time that produce the plotted series.
 */
import { useState } from "react";

import {
  Button,
  Form,
  Icon,
  NumberInput,
  SegmentedControl,
  Select,
  type ItemOrGroup,
  type SegmentedControlItem,
  type SelectItem,
  TextInput,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import {
  OverlayScrollArea,
  overlayScrollDrawerBodyStyle,
  overlayScrollDrawerViewportStyle,
} from "../../../../../components/overlay-scroll-area";
import { Section, SectionList } from "../../../../../components/section";
import { SimulationPanel } from "../shared/simulation-panel";
import { SERIES_COLORS } from "./dashboard-charts";
import {
  type DashboardExperimentSource,
  defaultSeriesName,
  DISTRIBUTION_TIME_AGGREGATION_LABELS,
  matchingMetricId,
  metricInfo,
  RUN_AGGREGATION_LABELS,
  SCALAR_TIME_AGGREGATION_LABELS,
  SERIES_TIME_AGGREGATION_LABELS,
  seriesAxis,
} from "./dashboard-data";

import type {
  Dashboard,
  DashboardAxis,
  DashboardRunAggregation,
  DashboardSeries,
  DashboardSeriesSource,
  DashboardTimeAggregation,
  DashboardWidget,
  DashboardWidgetKind,
} from "../../../../../../react/dashboards/context";

// Field labels read lighter than the section titles, as in the edit
// panels, so each section's title stands out above its fields.
export const panelFieldLabelStyle = css({
  "& [data-part='form-field'] > div:first-child": {
    fontWeight: "normal",
    color: "neutral.s90",
  },
});

const WIDGET_KIND_ITEMS: SelectItem<DashboardWidgetKind>[] = [
  { value: "line", text: "Line chart" },
  { value: "scatter", text: "Scatter plot" },
  { value: "bar", text: "Bar chart" },
  { value: "histogram", text: "Histogram" },
  { value: "heatmap", text: "Heatmap" },
  { value: "number", text: "Number card" },
];

export const WIDGET_KIND_LABELS: Record<DashboardWidgetKind, string> =
  Object.fromEntries(
    WIDGET_KIND_ITEMS.map((item) => [item.value, item.text]),
  ) as Record<DashboardWidgetKind, string>;

const RUN_AGGREGATION_ITEMS = (
  Object.keys(RUN_AGGREGATION_LABELS) as DashboardRunAggregation[]
).map((value) => ({ value, text: RUN_AGGREGATION_LABELS[value] }));

const TIME_AGGREGATION_VALUES: DashboardTimeAggregation[] = [
  "none",
  "mean",
  "min",
  "max",
  "sum",
];

const timeAggregationItems = (
  labels: Record<DashboardTimeAggregation, string>,
): SelectItem<DashboardTimeAggregation>[] =>
  TIME_AGGREGATION_VALUES.map((value) => ({ value, text: labels[value] }));

const SPAN_ITEMS: SegmentedControlItem<"1" | "2">[] = [
  { value: "1", label: "Half width" },
  { value: "2", label: "Full width" },
];

const TIME_SOURCE = "time";

const encodeSource = (source: DashboardSeriesSource): string =>
  source.kind === "time"
    ? TIME_SOURCE
    : `${source.experimentId}::${source.metricId}`;

const decodeSource = (value: string): DashboardSeriesSource => {
  if (value === TIME_SOURCE) {
    return { kind: "time" };
  }
  const separator = value.indexOf("::");
  return {
    kind: "metric",
    experimentId: value.slice(0, separator),
    metricId: value.slice(separator + 2),
  };
};

const twoColumnStyle = css({
  display: "grid",
  gridTemplateColumns: "[1fr 1fr]",
  gap: "3",
});

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
});

const seriesCardStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  padding: "3",
  borderRadius: "md",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.s30",
});

const seriesHeaderStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});

const seriesHeadingStyle = css({
  textStyle: "xs",
  fontWeight: "medium",
  color: "neutral.s80",
  flex: "1",
});

const swatchRowStyle = css({
  display: "flex",
  gap: "1.5",
  alignItems: "center",
});

const swatchStyle = css({
  width: "[16px]",
  height: "[16px]",
  borderRadius: "full",
  borderWidth: "[2px]",
  borderStyle: "solid",
  borderColor: "[transparent]",
  cursor: "pointer",
  padding: "0",
  "&[aria-pressed=true]": {
    borderColor: "neutral.s100",
  },
  _focusVisible: {
    outlineWidth: "[2px]",
    outlineStyle: "solid",
    outlineColor: "blue.s60",
    outlineOffset: "[1px]",
  },
});

const addSeriesStyle = css({
  alignSelf: "flex-start",
});

const firstMetricAxis = (
  dashboard: Dashboard,
  sources: readonly DashboardExperimentSource[],
): DashboardAxis => {
  for (const id of dashboard.experimentIds) {
    const source = sources.find((candidate) => candidate.id === id);
    const metric = source?.metrics[0];
    if (source && metric) {
      return {
        label: metric.label,
        source: {
          kind: "metric",
          experimentId: source.id,
          metricId: metric.id,
        },
        aggregateRuns: "mean",
        aggregateTime: "none",
      };
    }
  }
  return {
    label: "",
    source: { kind: "metric", experimentId: "", metricId: "" },
    aggregateRuns: "mean",
    aggregateTime: "none",
  };
};

const TIME_AXIS: DashboardAxis = {
  label: "Time",
  source: { kind: "time" },
  aggregateRuns: "mean",
  aggregateTime: "none",
};

/** A series built from an axis: same metric and aggregations, a palette colour. */
const seriesFromAxis = (
  axis: DashboardAxis,
  color: string,
): DashboardSeries => ({
  id: crypto.randomUUID(),
  name: "",
  color,
  source: axis.source,
  aggregateRuns: axis.aggregateRuns,
  aggregateTime: axis.aggregateTime,
});

/** The first palette colour no series uses yet, cycling once all are taken. */
const nextSeriesColor = (series: readonly DashboardSeries[]): string =>
  SERIES_COLORS.find((color) => !series.some((s) => s.color === color)) ??
  SERIES_COLORS[series.length % SERIES_COLORS.length]!;

/**
 * The series "Add series" appends: the last series' metric on the next
 * dashboard experiment that has it and is not plotted yet (the usual
 * comparison), else a copy of the last series to re-point.
 */
const nextSeries = (
  draft: DashboardWidget,
  dashboard: Dashboard,
  sources: readonly DashboardExperimentSource[],
): DashboardSeries => {
  const color = nextSeriesColor(draft.series);
  const last = draft.series.at(-1);
  if (!last || last.source.kind !== "metric") {
    return seriesFromAxis(firstMetricAxis(dashboard, sources), color);
  }
  const { source: lastSource } = last;
  const metric = metricInfo(
    sources,
    lastSource.experimentId,
    lastSource.metricId,
  );
  if (metric) {
    for (const id of dashboard.experimentIds) {
      const candidate = sources.find((source) => source.id === id);
      if (!candidate) {
        continue;
      }
      const metricId = matchingMetricId(candidate, metric);
      if (
        metricId !== null &&
        !draft.series.some(
          (s) =>
            s.source.kind === "metric" &&
            s.source.experimentId === candidate.id &&
            s.source.metricId === metricId,
        )
      ) {
        return {
          ...last,
          id: crypto.randomUUID(),
          name: "",
          color,
          source: { kind: "metric", experimentId: candidate.id, metricId },
        };
      }
    }
  }
  return { ...last, id: crypto.randomUUID(), name: "", color };
};

export const newWidgetDraft = (
  dashboard: Dashboard,
  sources: readonly DashboardExperimentSource[],
): DashboardWidget => {
  const y = firstMetricAxis(dashboard, sources);
  return {
    id: crypto.randomUUID(),
    kind: "line",
    title: "",
    x: TIME_AXIS,
    y,
    series: [seriesFromAxis(y, SERIES_COLORS[0]!)],
    binCount: 20,
    decimals: 1,
    unit: "",
    compareExperiments: false,
    span: 1,
  };
};

/** Re-shape the axes when the chart type changes so each axis means what the type needs. */
const axesForKind = (
  kind: DashboardWidgetKind,
  draft: DashboardWidget,
): Pick<DashboardWidget, "x" | "y" | "series"> => {
  const firstSeries = draft.series[0];
  // Leaving a line or scatter chart, the first series becomes the y axis.
  const fromSeries =
    (draft.kind === "line" || draft.kind === "scatter") && firstSeries
      ? { ...seriesAxis(firstSeries), label: draft.y.label }
      : null;
  const metricAxis =
    fromSeries?.source.kind === "metric"
      ? fromSeries
      : draft.y.source.kind === "metric"
        ? draft.y
        : draft.x.source.kind === "metric"
          ? draft.x
          : draft.y;
  const series =
    draft.series.length > 0
      ? draft.series
      : [seriesFromAxis(metricAxis, SERIES_COLORS[0]!)];
  switch (kind) {
    case "line":
    case "scatter":
      return {
        x: draft.x.source.kind === "time" ? draft.x : { ...TIME_AXIS },
        y: metricAxis,
        series,
      };
    case "bar":
      return {
        x: { ...TIME_AXIS, label: "Experiment" },
        y: metricAxis,
        series,
      };
    case "histogram":
      return {
        x: { ...metricAxis, aggregateTime: "none" },
        y: { ...TIME_AXIS, label: "Runs" },
        series,
      };
    case "heatmap":
      return {
        x: { ...TIME_AXIS },
        y: { ...metricAxis, aggregateTime: "none" },
        series,
      };
    case "number":
      return { x: { ...TIME_AXIS }, y: metricAxis, series };
  }
};

const defaultTitle = (
  widget: DashboardWidget,
  sources: readonly DashboardExperimentSource[],
): string => {
  const firstSeries = widget.series[0];
  const axis =
    widget.kind === "histogram"
      ? widget.x
      : (widget.kind === "line" || widget.kind === "scatter") && firstSeries
        ? seriesAxis(firstSeries)
        : widget.y;
  const label =
    axis.source.kind === "metric"
      ? (metricInfo(sources, axis.source.experimentId, axis.source.metricId)
          ?.label ?? "Metric")
      : "Metric";
  switch (widget.kind) {
    case "line":
    case "scatter":
      return widget.series.length > 1
        ? `${label} across ${widget.series.length} series`
        : `${label} over time`;
    case "bar":
      return `${label} by experiment`;
    case "histogram":
      return `${label} distribution`;
    case "heatmap":
      return `${label} spread over time`;
    case "number":
      return label;
  }
};

const AxisFields = ({
  axis,
  onChange,
  sourceItems,
  allowTime,
  context,
  sources,
  showAggregations = true,
  plotLabel,
  labelField = "Axis label",
  labelPlaceholder,
  labelFollowsMetric = true,
}: {
  axis: DashboardAxis;
  onChange: (axis: DashboardAxis) => void;
  sourceItems: ReadonlyArray<ItemOrGroup<SelectItem<string>>>;
  allowTime: boolean;
  context: "series" | "scalar" | "distribution";
  sources: readonly DashboardExperimentSource[];
  showAggregations?: boolean;
  /** Accessible name of the select, distinct per series; defaults to its caption. */
  plotLabel?: string;
  /** Caption of the free-text field: an axis label or a series name. */
  labelField?: string;
  labelPlaceholder?: string;
  /** Rewrite an untouched label when the metric changes. Off for series names, whose placeholder already follows the metric. */
  labelFollowsMetric?: boolean;
}) => {
  const isMetric = axis.source.kind === "metric";
  const timeLabels =
    context === "series"
      ? SERIES_TIME_AGGREGATION_LABELS
      : context === "scalar"
        ? SCALAR_TIME_AGGREGATION_LABELS
        : DISTRIBUTION_TIME_AGGREGATION_LABELS;
  const items = allowTime
    ? [{ value: TIME_SOURCE, text: "Time" }, ...sourceItems]
    : sourceItems;
  // An axis that can run over time takes values; everything else a metric.
  const caption = allowTime ? "Values" : "Metric";
  return (
    <>
      <Form.Field label={caption} size="sm">
        <Select
          aria-label={plotLabel ?? caption}
          size="sm"
          // An empty metric source (no experiment data yet) shows the
          // placeholder rather than its encoded "::" form.
          value={
            axis.source.kind === "metric" && axis.source.experimentId === ""
              ? null
              : encodeSource(axis.source)
          }
          items={items}
          placeholder={
            sources.length === 0 ? "No experiment data" : "Choose a metric"
          }
          onChange={(value) => {
            if (value === null) {
              return;
            }
            const source = decodeSource(value);
            const previousLabel =
              axis.source.kind === "metric"
                ? metricInfo(
                    sources,
                    axis.source.experimentId,
                    axis.source.metricId,
                  )?.label
                : "Time";
            const nextLabel =
              source.kind === "metric"
                ? (metricInfo(sources, source.experimentId, source.metricId)
                    ?.label ?? axis.label)
                : "Time";
            onChange({
              ...axis,
              source,
              // Keep a hand-written label; follow the metric otherwise.
              label:
                labelFollowsMetric &&
                (axis.label === "" || axis.label === previousLabel)
                  ? nextLabel
                  : axis.label,
            });
          }}
        />
      </Form.Field>
      <Form.Field
        label={labelField}
        size="sm"
        errors={
          labelFollowsMetric && axis.label.trim() === ""
            ? ["Give the axis a label."]
            : undefined
        }
      >
        <TextInput
          size="sm"
          value={axis.label}
          placeholder={labelPlaceholder}
          invalid={labelFollowsMetric && axis.label.trim() === ""}
          onChange={(label) => onChange({ ...axis, label })}
        />
      </Form.Field>
      {isMetric && showAggregations ? (
        <div className={twoColumnStyle}>
          {context !== "distribution" ? (
            <Form.Field label="Over runs" size="sm">
              <Select
                required
                aria-label="Aggregate over runs"
                size="sm"
                value={axis.aggregateRuns}
                items={RUN_AGGREGATION_ITEMS}
                onChange={(aggregateRuns) =>
                  onChange({ ...axis, aggregateRuns })
                }
              />
            </Form.Field>
          ) : null}
          <Form.Field label="Over time" size="sm">
            <Select
              required
              aria-label="Aggregate over time"
              size="sm"
              value={axis.aggregateTime}
              items={timeAggregationItems(timeLabels)}
              onChange={(aggregateTime) => onChange({ ...axis, aggregateTime })}
            />
          </Form.Field>
        </div>
      ) : null}
    </>
  );
};

/** One plotted series of a line or scatter chart: colour, name, metric and aggregations. */
const SeriesFields = ({
  series,
  index,
  removable,
  sourceItems,
  sources,
  onChange,
  onRemove,
}: {
  series: DashboardSeries;
  index: number;
  removable: boolean;
  sourceItems: ReadonlyArray<ItemOrGroup<SelectItem<string>>>;
  sources: readonly DashboardExperimentSource[];
  onChange: (series: DashboardSeries) => void;
  onRemove: () => void;
}) => {
  const ordinal = index + 1;
  return (
    <div
      className={seriesCardStyle}
      role="group"
      aria-label={`Series ${ordinal}`}
    >
      <div className={seriesHeaderStyle}>
        <span className={seriesHeadingStyle}>Series {ordinal}</span>
        <div
          className={swatchRowStyle}
          role="group"
          aria-label={`Colour of series ${ordinal}`}
        >
          {SERIES_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className={swatchStyle}
              style={{ backgroundColor: color }}
              aria-label={`Colour ${color}`}
              aria-pressed={series.color === color}
              onClick={() => onChange({ ...series, color })}
            />
          ))}
        </div>
        {removable ? (
          <Button
            size="xs"
            variant="ghost"
            tone="error"
            iconName="trash"
            aria-label={`Remove series ${ordinal}`}
            tooltip="Remove series"
            onClick={onRemove}
          />
        ) : null}
      </div>
      <AxisFields
        axis={seriesAxis(series)}
        onChange={(axis) =>
          onChange({
            ...series,
            name: axis.label,
            source: axis.source,
            aggregateRuns: axis.aggregateRuns,
            aggregateTime: axis.aggregateTime,
          })
        }
        sourceItems={sourceItems}
        allowTime={false}
        context="series"
        sources={sources}
        plotLabel={`Metric of series ${ordinal}`}
        labelField="Name"
        labelPlaceholder={defaultSeriesName(series, sources)}
        labelFollowsMetric={false}
      />
    </div>
  );
};

export const WidgetPanel = ({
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

  // With several experiments the closed select must still say which one a
  // metric comes from, so the item text carries the experiment name.
  const severalExperiments = dashboard.experimentIds.length > 1;
  const sourceItems: ItemOrGroup<SelectItem<string>>[] =
    dashboard.experimentIds.flatMap((id) => {
      const source = sources.find((candidate) => candidate.id === id);
      if (!source || source.metrics.length === 0) {
        return [];
      }
      const experimentName = source.name.replace(/^Sample: /, "");
      return [
        {
          id: source.id,
          label: source.name,
          items: source.metrics.map((metric) => ({
            value: encodeSource({
              kind: "metric",
              experimentId: source.id,
              metricId: metric.id,
            }),
            text: severalExperiments
              ? `${metric.label} · ${experimentName}`
              : metric.label,
          })),
        },
      ];
    });

  const metricAxis = draft.kind === "histogram" ? draft.x : draft.y;
  const hasMetric = (source: DashboardSeriesSource) =>
    source.kind === "metric" && source.metricId !== "";
  // Every chart axis needs a label; a card with a blank axis reads as unfinished.
  const labelsMissing =
    draft.kind !== "number" &&
    (draft.x.label.trim() === "" || draft.y.label.trim() === "");
  const canSubmit =
    !labelsMissing &&
    (draft.kind === "line" || draft.kind === "scatter"
      ? draft.series.length > 0 &&
        draft.series.every((series) => hasMetric(series.source))
      : hasMetric(metricAxis.source));

  const setSeries = (id: string) => (next: DashboardSeries) =>
    setDraft((current) => ({
      ...current,
      series: current.series.map((series) =>
        series.id === id ? next : series,
      ),
    }));
  const removeSeries = (id: string) =>
    setDraft((current) => ({
      ...current,
      series: current.series.filter((series) => series.id !== id),
    }));
  const addSeries = () =>
    setDraft((current) => ({
      ...current,
      series: [...current.series, nextSeries(current, dashboard, sources)],
    }));

  const submit = () => {
    if (!canSubmit) {
      return;
    }
    onSubmit({
      ...draft,
      title: draft.title.trim() || defaultTitle(draft, sources),
    });
  };

  const setAxis = (axis: "x" | "y") => (next: DashboardAxis) =>
    setDraft((current) => ({ ...current, [axis]: next }));

  return (
    <SimulationPanel
      title={mode === "create" ? "Add widget" : "Edit widget"}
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
            <Section stacked collapsible title="Widget">
              <Form.Field label="Type" size="sm">
                <Select
                  required
                  aria-label="Widget type"
                  size="sm"
                  value={draft.kind}
                  items={WIDGET_KIND_ITEMS}
                  onChange={(kind) =>
                    setDraft((current) => ({
                      ...current,
                      kind,
                      ...axesForKind(kind, current),
                    }))
                  }
                />
              </Form.Field>
              <Form.Field label="Title" size="sm">
                <TextInput
                  size="sm"
                  value={draft.title}
                  placeholder={defaultTitle(draft, sources)}
                  onChange={(title) =>
                    setDraft((current) => ({ ...current, title }))
                  }
                />
              </Form.Field>
              {sourceItems.length === 0 ? (
                <p className={noteStyle}>
                  This dashboard has no experiment data. Add an experiment from
                  the dashboard&apos;s menu to plot its metrics.
                </p>
              ) : null}
            </Section>

            {draft.kind === "line" || draft.kind === "scatter" ? (
              <>
                <Section stacked collapsible title="X axis">
                  <AxisFields
                    axis={draft.x}
                    onChange={setAxis("x")}
                    sourceItems={sourceItems}
                    allowTime
                    context="series"
                    sources={sources}
                  />
                </Section>
                <Section stacked collapsible title="Y axis">
                  <Form.Field
                    label="Axis label"
                    size="sm"
                    errors={
                      draft.y.label.trim() === ""
                        ? ["Give the axis a label."]
                        : undefined
                    }
                  >
                    <TextInput
                      size="sm"
                      value={draft.y.label}
                      invalid={draft.y.label.trim() === ""}
                      onChange={(label) => setAxis("y")({ ...draft.y, label })}
                    />
                  </Form.Field>
                </Section>
                <Section stacked collapsible title="Series">
                  {draft.series.map((series, index) => (
                    <SeriesFields
                      key={series.id}
                      series={series}
                      index={index}
                      removable={draft.series.length > 1}
                      sourceItems={sourceItems}
                      sources={sources}
                      onChange={setSeries(series.id)}
                      onRemove={() => removeSeries(series.id)}
                    />
                  ))}
                  <Button
                    size="xs"
                    variant="subtle"
                    className={addSeriesStyle}
                    prefix={<Icon name="plus" size="xs" />}
                    onClick={addSeries}
                    disabled={sourceItems.length === 0}
                  >
                    Add series
                  </Button>
                  <p className={noteStyle}>
                    Each series plots one metric from one experiment in its own
                    colour, so the same metric from two experiments can share a
                    chart.
                  </p>
                </Section>
              </>
            ) : null}

            {draft.kind === "bar" ? (
              <>
                <Section stacked collapsible title="Bars">
                  <p className={noteStyle}>
                    One bar per experiment on the dashboard, each showing the
                    metric below on that experiment.
                  </p>
                  <Form.Field
                    label="Axis label"
                    size="sm"
                    errors={
                      draft.x.label.trim() === ""
                        ? ["Give the axis a label."]
                        : undefined
                    }
                  >
                    <TextInput
                      size="sm"
                      value={draft.x.label}
                      invalid={draft.x.label.trim() === ""}
                      onChange={(label) => setAxis("x")({ ...draft.x, label })}
                    />
                  </Form.Field>
                </Section>
                <Section stacked collapsible title="Y axis">
                  <AxisFields
                    axis={draft.y}
                    onChange={setAxis("y")}
                    sourceItems={sourceItems}
                    allowTime={false}
                    context="scalar"
                    sources={sources}
                  />
                </Section>
              </>
            ) : null}

            {draft.kind === "histogram" ? (
              <>
                <Section stacked collapsible title="Values (X axis)">
                  <AxisFields
                    axis={draft.x}
                    onChange={setAxis("x")}
                    sourceItems={sourceItems}
                    allowTime={false}
                    context="distribution"
                    sources={sources}
                  />
                  <Form.Field label="Bins" size="sm">
                    <NumberInput
                      size="sm"
                      aria-label="Bins"
                      min={2}
                      max={100}
                      step={1}
                      value={draft.binCount}
                      onChange={(binCount) =>
                        setDraft((current) => ({
                          ...current,
                          binCount: binCount ?? current.binCount,
                        }))
                      }
                    />
                  </Form.Field>
                </Section>
                <Section stacked collapsible title="Count (Y axis)">
                  <Form.Field
                    label="Axis label"
                    size="sm"
                    errors={
                      draft.y.label.trim() === ""
                        ? ["Give the axis a label."]
                        : undefined
                    }
                  >
                    <TextInput
                      size="sm"
                      value={draft.y.label}
                      invalid={draft.y.label.trim() === ""}
                      onChange={(label) => setAxis("y")({ ...draft.y, label })}
                    />
                  </Form.Field>
                </Section>
              </>
            ) : null}

            {draft.kind === "heatmap" ? (
              <>
                <Section stacked collapsible title="X axis">
                  <p className={noteStyle}>
                    Time runs along the x axis. Each column is one frame; colour
                    is the share of runs whose value fell in that bin.
                  </p>
                  <Form.Field
                    label="Axis label"
                    size="sm"
                    errors={
                      draft.x.label.trim() === ""
                        ? ["Give the axis a label."]
                        : undefined
                    }
                  >
                    <TextInput
                      size="sm"
                      value={draft.x.label}
                      invalid={draft.x.label.trim() === ""}
                      onChange={(label) => setAxis("x")({ ...draft.x, label })}
                    />
                  </Form.Field>
                </Section>
                <Section stacked collapsible title="Y axis">
                  <AxisFields
                    axis={draft.y}
                    onChange={setAxis("y")}
                    sourceItems={sourceItems}
                    allowTime={false}
                    context="distribution"
                    sources={sources}
                    showAggregations={false}
                  />
                  <Form.Field label="Value bins" size="sm">
                    <NumberInput
                      size="sm"
                      aria-label="Value bins"
                      min={2}
                      max={100}
                      step={1}
                      value={draft.binCount}
                      onChange={(binCount) =>
                        setDraft((current) => ({
                          ...current,
                          binCount: binCount ?? current.binCount,
                        }))
                      }
                    />
                  </Form.Field>
                </Section>
              </>
            ) : null}

            {draft.kind === "number" ? (
              <Section stacked collapsible title="Value">
                <AxisFields
                  axis={draft.y}
                  onChange={setAxis("y")}
                  sourceItems={sourceItems}
                  allowTime={false}
                  context="scalar"
                  sources={sources}
                />
                <div className={twoColumnStyle}>
                  <Form.Field label="Decimals" size="sm">
                    <NumberInput
                      size="sm"
                      aria-label="Decimals"
                      min={0}
                      max={6}
                      step={1}
                      value={draft.decimals}
                      onChange={(decimals) =>
                        setDraft((current) => ({
                          ...current,
                          decimals: decimals ?? current.decimals,
                        }))
                      }
                    />
                  </Form.Field>
                  <Form.Field label="Unit" size="sm">
                    <TextInput
                      size="sm"
                      value={draft.unit}
                      placeholder="e.g. units, %"
                      onChange={(unit) =>
                        setDraft((current) => ({ ...current, unit }))
                      }
                    />
                  </Form.Field>
                </div>
              </Section>
            ) : null}

            <Section stacked collapsible title="Layout">
              <Form.Field label="Width" size="sm">
                <SegmentedControl
                  size="sm"
                  aria-label="Widget width"
                  items={SPAN_ITEMS}
                  value={String(draft.span) as "1" | "2"}
                  onChange={(span) =>
                    setDraft((current) => ({
                      ...current,
                      span: span === "2" ? 2 : 1,
                    }))
                  }
                />
              </Form.Field>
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
          <Button size="sm" onClick={submit} disabled={!canSubmit}>
            {mode === "create" ? "Add widget" : "Save"}
          </Button>
        }
      />
    </SimulationPanel>
  );
};
