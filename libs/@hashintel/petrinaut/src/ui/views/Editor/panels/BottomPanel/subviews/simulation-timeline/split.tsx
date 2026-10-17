import { use, useState } from "react";

import { Button, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ExecutionFrameSourceContext } from "../../../../../../../react/execution-frame/context";
import {
  EditorContext,
  type TimelineView,
} from "../../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../../react/state/sdcpn-context";
import { type LanePlot, UPlotChart } from "./chart";
import { useStreamingData } from "./use-streaming-data";

import type { TimelineSeriesMeta } from "./types";
import type { FC } from "react";

/** Width of the name column to the left of every lane. */
const LABEL_WIDTH = 180;
const LANE_HEIGHT = 40;
const TIME_AXIS_HEIGHT = 26;

const splitContainerStyle = css({
  flex: "[1]",
  minHeight: "[0]",
  overflowY: "auto",
  overflowX: "hidden",
});

const sectionHeaderStyle = css({
  position: "sticky",
  top: "[0]",
  zIndex: "[1]",
  display: "flex",
  alignItems: "center",
  gap: "2",
  height: "[32px]",
  paddingLeft: "1",
  paddingRight: "2",
  backgroundColor: "neutral.s10",
  borderTopWidth: "thin",
  borderBottomWidth: "thin",
  borderColor: "neutral.bd.subtle",
});

const sectionTitleStyle = css({
  fontSize: "[12px]",
  fontWeight: "semibold",
  color: "neutral.fg.body",
  whiteSpace: "nowrap",
});

const sectionDescriptionStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  fontSize: "[12px]",
  color: "neutral.a100",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const laneStyle = css({
  display: "flex",
  alignItems: "stretch",
  "& + &": {
    borderTopWidth: "thin",
    borderColor: "neutral.bd.subtle",
  },
});

const laneLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: 0,
  paddingX: "3",
  fontSize: "[12px]",
  color: "neutral.fg.body",
  overflow: "hidden",
});

const laneNameStyle = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const laneDotStyle = css({
  width: "[8px]",
  height: "[8px]",
  borderRadius: "[50%]",
  flexShrink: 0,
});

const laneChartStyle = css({
  position: "relative",
  flex: "[1]",
  minWidth: "[0]",
});

const sectionNoteStyle = css({
  paddingX: "3",
  paddingY: "2",
  fontSize: "[12px]",
  color: "neutral.a100",
});

const ShownMenu: FC<{
  title: string;
  series: TimelineSeriesMeta[];
  hiddenSeries: Set<string>;
  onHiddenSeriesChange: (hiddenSeries: Set<string>) => void;
}> = ({ title, series, hiddenSeries, onHiddenSeriesChange }) => {
  const shown = series.filter((s) => !hiddenSeries.has(s.seriesId)).length;

  const setAll = (hidden: boolean) => {
    const next = new Set(hiddenSeries);
    for (const s of series) {
      if (hidden) {
        next.add(s.seriesId);
      } else {
        next.delete(s.seriesId);
      }
    }
    onHiddenSeriesChange(next);
  };

  const toggle = (seriesId: string) => {
    const next = new Set(hiddenSeries);
    if (next.has(seriesId)) {
      next.delete(seriesId);
    } else {
      next.add(seriesId);
    }
    onHiddenSeriesChange(next);
  };

  return (
    <Menu
      position="bottom-end"
      trigger={
        <Button
          size="xs"
          variant="subtle"
          iconName={shown === 0 ? "eyeSlash" : "eye"}
          aria-label={`${shown} of ${series.length} ${title.toLowerCase()} shown`}
        >
          {shown}/{series.length} shown
        </Button>
      }
      items={[
        {
          id: "show-all",
          text: "Show all",
          keepOpenOnSelect: true,
          disabled: shown === series.length,
          onClick: () => setAll(false),
        },
        {
          id: "hide-all",
          text: "Hide all",
          keepOpenOnSelect: true,
          disabled: shown === 0,
          onClick: () => setAll(true),
        },
        {
          id: "series",
          label: title,
          items: series.map((s) => ({
            id: s.seriesId,
            text: s.seriesName,
            selected: !hiddenSeries.has(s.seriesId),
            selectedStyle: "checkbox" as const,
            keepOpenOnSelect: true,
            onClick: () => toggle(s.seriesId),
          })),
        },
      ]}
    />
  );
};

/**
 * One group of lanes: a sticky header naming the group, then every shown
 * series on its own small chart. The first lane carries the time axis and
 * the playhead's head; the others only the line, so the lanes read as one
 * chart cut into rows.
 */
const TimelineSection: FC<{
  title: string;
  description: string;
  view: TimelineView;
  paused: boolean;
  /** How each lane plots its series; see `LanePlot`. */
  plot?: LanePlot;
}> = ({ title, description, view, paused, plot = "line" }) => {
  const {
    hiddenTimelineSeriesIds: hiddenSeries,
    setHiddenTimelineSeriesIds: setHiddenSeries,
  } = use(EditorContext);
  const source = use(ExecutionFrameSourceContext);
  const { store, metricError } = useStreamingData(source, {
    paused,
    view,
    lanes: true,
  });
  const [open, setOpen] = useState(true);

  const shownSeries = store.series.filter((s) => !hiddenSeries.has(s.seriesId));
  const hasData = store.length > 0 && source.totalFrames > 0;

  return (
    <section aria-label={title}>
      <header className={sectionHeaderStyle}>
        <Button
          size="xs"
          variant="ghost"
          iconName={open ? "chevronDown" : "chevronRight"}
          aria-label={`${open ? "Collapse" : "Expand"} ${title}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        />
        <span className={sectionTitleStyle}>{title}</span>
        <span className={sectionDescriptionStyle}>{description}</span>
        {store.series.length > 0 && (
          <ShownMenu
            title={title}
            series={store.series}
            hiddenSeries={hiddenSeries}
            onHiddenSeriesChange={setHiddenSeries}
          />
        )}
      </header>
      {open &&
        (metricError ? (
          <div className={sectionNoteStyle} style={{ color: "#b91c1c" }}>
            {metricError}
          </div>
        ) : store.series.length === 0 ? (
          <div className={sectionNoteStyle}>Nothing to plot</div>
        ) : shownSeries.length === 0 ? (
          <div className={sectionNoteStyle}>All hidden</div>
        ) : !hasData ? (
          <div className={sectionNoteStyle}>No simulation data available</div>
        ) : (
          shownSeries.map((s, index) => {
            const withAxis = index === 0;
            return (
              <div
                key={s.seriesId}
                className={laneStyle}
                data-timeline-lane={s.seriesId}
                style={{
                  height: LANE_HEIGHT + (withAxis ? TIME_AXIS_HEIGHT : 0),
                }}
              >
                <div
                  className={laneLabelStyle}
                  style={{
                    width: LABEL_WIDTH,
                    paddingTop: withAxis ? TIME_AXIS_HEIGHT : 0,
                  }}
                >
                  <span
                    className={laneDotStyle}
                    style={{ backgroundColor: s.color }}
                  />
                  <span className={laneNameStyle} title={s.seriesName}>
                    {s.seriesName}
                  </span>
                </div>
                <UPlotChart
                  className={laneChartStyle}
                  variant="lane"
                  onlySeriesId={s.seriesId}
                  showTimeAxis={withAxis}
                  lanePlot={plot}
                  store={store}
                  chartType="run"
                  hiddenSeries={hiddenSeries}
                  totalFrames={source.totalFrames}
                  currentFrameIndex={source.currentFrameIndex}
                  onScrub={source.scrubToFrame}
                  paused={paused}
                />
              </div>
            );
          })
        ))}
    </section>
  );
};

const PLACES_VIEW: TimelineView = { kind: "per-place" };
const TRANSITIONS_VIEW: TimelineView = { kind: "per-transition" };

/**
 * The split timeline: places and transitions each in their own group of
 * lanes, plus the picked metric when the view picker names one.
 */
export const SplitTimeline: FC<{ paused: boolean }> = ({ paused }) => {
  const { timelineView } = use(EditorContext);
  const {
    petriNetDefinition: { metrics = [] },
  } = use(SDCPNContext);
  const metric =
    timelineView.kind === "metric"
      ? metrics.find((m) => m.id === timelineView.metricId)
      : undefined;

  return (
    <div className={splitContainerStyle} data-timeline-split>
      <TimelineSection
        title="Places"
        description="Token count over time"
        view={PLACES_VIEW}
        paused={paused}
      />
      <TimelineSection
        title="Transitions"
        description="One tick per firing; dense stretches shaded"
        view={TRANSITIONS_VIEW}
        paused={paused}
        plot="ticks"
      />
      {metric && (
        <TimelineSection
          key={metric.id}
          title="Metric"
          description={metric.name}
          view={timelineView}
          paused={paused}
        />
      )}
    </div>
  );
};
