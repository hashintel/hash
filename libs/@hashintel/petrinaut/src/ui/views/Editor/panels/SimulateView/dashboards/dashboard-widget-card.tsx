/**
 * One dashboard widget: a chart card whose body is drawn from the widget's
 * axis configuration and the dashboard's experiment data.
 */
import { type ReactNode, useMemo, useRef } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useElementSize } from "../../../../../../react/hooks/use-element-size";
import { ChartCard, ChartCardMenu } from "../shared/chart-card";
import {
  BarChart,
  type ChartBar,
  type ChartSeries,
  EmptyChart,
  HeatmapChart,
  HistogramChart,
  LineChart,
  NumberCardBody,
  SERIES_COLORS,
} from "./dashboard-charts";
import {
  type DashboardExperimentSource,
  heatmapForAxis,
  histogramForAxis,
  matchingMetricId,
  metricHasDistribution,
  metricInfo,
  scalarForAxis,
  seriesAxis,
  seriesForAxis,
  seriesName,
} from "./dashboard-data";
import { OptimizationWidgetBody } from "./optimization-widgets";

import type {
  Dashboard,
  DashboardAxis,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";

const bodyFillStyle = css({
  width: "full",
  height: "full",
  minWidth: "[0]",
  minHeight: "[0]",
  overflow: "hidden",
});

const legendStyle = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "3",
  textStyle: "xs",
  color: "neutral.s90",
  "& > span": { display: "inline-flex", alignItems: "center", gap: "1.5" },
  "& i": {
    display: "inline-block",
    width: "[10px]",
    height: "[10px]",
    borderRadius: "full",
  },
});

const metricLabel = (
  axis: DashboardAxis,
  sources: readonly DashboardExperimentSource[],
): string =>
  axis.source.kind === "metric"
    ? (metricInfo(sources, axis.source.experimentId, axis.source.metricId)
        ?.label ?? "Metric")
    : "Time";

/** The y axis re-pointed at another experiment's matching metric. */
const axisOnExperiment = (
  axis: DashboardAxis,
  source: DashboardExperimentSource,
  sources: readonly DashboardExperimentSource[],
): DashboardAxis | null => {
  if (axis.source.kind !== "metric") {
    return null;
  }
  const metric = metricInfo(
    sources,
    axis.source.experimentId,
    axis.source.metricId,
  );
  if (!metric) {
    return null;
  }
  const metricId = matchingMetricId(source, metric);
  return metricId === null
    ? null
    : {
        ...axis,
        source: { kind: "metric", experimentId: source.id, metricId },
      };
};

const dashboardSources = (
  dashboard: Dashboard,
  sources: readonly DashboardExperimentSource[],
): DashboardExperimentSource[] =>
  dashboard.experimentIds.flatMap((id) => {
    const source = sources.find((candidate) => candidate.id === id);
    return source ? [source] : [];
  });

const toSeries = (
  name: string,
  color: string,
  xAxis: DashboardAxis,
  yAxis: DashboardAxis,
  sources: readonly DashboardExperimentSource[],
): ChartSeries | null => {
  const ySeries = seriesForAxis(sources, yAxis);
  if (!ySeries) {
    return null;
  }
  const xSeries =
    xAxis.source.kind === "time" ? null : seriesForAxis(sources, xAxis);
  const length =
    xSeries === null
      ? ySeries.values.length
      : Math.min(xSeries.values.length, ySeries.values.length);
  const points = [];
  for (let index = 0; index < length; index += 1) {
    const y = ySeries.values[index];
    const x = xSeries === null ? ySeries.times[index] : xSeries.values[index];
    if (x !== null && x !== undefined && y !== null && y !== undefined) {
      points.push({ x, y });
    }
  }
  return { name, color, points };
};

export const DashboardWidgetCard = ({
  widget,
  dashboard,
  sources,
  onEdit,
  onRemove,
}: {
  widget: DashboardWidget;
  dashboard: Dashboard;
  sources: readonly DashboardExperimentSource[];
  onEdit: () => void;
  onRemove: () => void;
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(bodyRef, { debounce: 50 });

  const actions = (
    <>
      <Button
        iconName="pencil"
        variant="ghost"
        size="xs"
        aria-label={`Edit ${widget.title}`}
        tooltip="Edit widget"
        onClick={onEdit}
      />
      <ChartCardMenu
        label={`Options for ${widget.title}`}
        items={[
          {
            id: "edit",
            text: "Edit widget",
            icon: "pencil",
            onClick: onEdit,
          },
          {
            id: "remove",
            text: "Remove widget",
            icon: "trash",
            onClick: onRemove,
          },
        ]}
      />
    </>
  );

  const content = useMemo(() => {
    const members = dashboardSources(dashboard, sources);
    if (widget.optimization) {
      return {
        footer: undefined as ReactNode,
        body: (
          <OptimizationWidgetBody
            optimization={widget.optimization}
            sources={sources}
            size={size}
          />
        ),
      };
    }
    switch (widget.kind) {
      case "number": {
        const value = scalarForAxis(sources, widget.y);
        return {
          footer: undefined as ReactNode,
          body: (
            <NumberCardBody
              value={value}
              unit={widget.unit}
              decimals={widget.decimals}
              caption={metricLabel(widget.y, sources)}
            />
          ),
        };
      }
      case "line":
      case "scatter": {
        const series: ChartSeries[] = [];
        widget.series.forEach((entry) => {
          const yAxis = seriesAxis(entry);
          // A metric x axis follows each series to its own experiment.
          const { source: entrySource } = entry;
          const member =
            entrySource.kind === "metric"
              ? sources.find(
                  (candidate) => candidate.id === entrySource.experimentId,
                )
              : undefined;
          const xAxis =
            widget.x.source.kind === "time" || !member
              ? widget.x
              : (axisOnExperiment(widget.x, member, sources) ?? widget.x);
          const drawn = toSeries(
            seriesName(entry, sources),
            entry.color,
            xAxis,
            yAxis,
            sources,
          );
          if (drawn) {
            series.push(drawn);
          }
        });
        return {
          footer:
            series.length > 1 ? (
              <div className={legendStyle}>
                {series.map((entry) => (
                  <span key={`${entry.color} ${entry.name}`}>
                    <i style={{ backgroundColor: entry.color }} />
                    {entry.name}
                  </span>
                ))}
              </div>
            ) : undefined,
          body: size ? (
            <LineChart
              series={series}
              xLabel={widget.x.label}
              yLabel={widget.y.label}
              size={size}
              kind={widget.kind}
            />
          ) : null,
        };
      }
      case "bar": {
        const bars: ChartBar[] = members.map((member, index) => {
          const axis = axisOnExperiment(widget.y, member, sources);
          return {
            label: member.name.replace(/^Sample: /, ""),
            value: axis ? scalarForAxis(sources, axis) : null,
            color: SERIES_COLORS[index % SERIES_COLORS.length]!,
          };
        });
        return {
          footer: undefined,
          body: size ? (
            <BarChart
              bars={bars}
              xLabel={widget.x.label}
              yLabel={widget.y.label}
              size={size}
            />
          ) : null,
        };
      }
      case "histogram": {
        const histogram = histogramForAxis(sources, widget.x, widget.binCount);
        const hasDistribution =
          widget.x.source.kind === "metric" &&
          metricHasDistribution(
            sources,
            widget.x.source.experimentId,
            widget.x.source.metricId,
          );
        return {
          footer: undefined,
          body: size ? (
            histogram ? (
              <HistogramChart
                histogram={histogram}
                xLabel={widget.x.label}
                yLabel={widget.y.label}
                size={size}
                color={SERIES_COLORS[0]}
              />
            ) : (
              <EmptyChart
                size={size}
                message={
                  hasDistribution
                    ? "No data for this widget yet"
                    : "This metric keeps one value per frame, so the runs cannot be binned. Choose a metric that records every run."
                }
              />
            )
          ) : null,
        };
      }
      case "heatmap": {
        const heatmap = heatmapForAxis(sources, widget.y, widget.binCount);
        return {
          footer: undefined,
          body: size ? (
            heatmap ? (
              <HeatmapChart
                heatmap={heatmap}
                xLabel={widget.x.label}
                yLabel={widget.y.label}
                size={size}
              />
            ) : (
              <EmptyChart
                size={size}
                message="This metric keeps one value per frame, so the runs cannot be binned. Choose a metric that records every run."
              />
            )
          ) : null,
        };
      }
    }
  }, [dashboard, size, sources, widget]);

  return (
    <ChartCard
      title={widget.title}
      header="plain"
      actions={actions}
      footer={content.footer}
      className={css({ flex: "[1 1 auto]", width: "full", minHeight: "[0]" })}
    >
      <div ref={bodyRef} className={bodyFillStyle}>
        {content.body}
      </div>
    </ChartCard>
  );
};
