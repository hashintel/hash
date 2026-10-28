import { use, useRef } from "react";

import { ExecutionFrameSourceContext } from "../../../../../../../react/execution-frame/context";
import { useElementOnScreen } from "../../../../../../../react/hooks/use-element-on-screen";
import { EditorContext } from "../../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../../react/state/sdcpn-context";
import { UPlotChart } from "./chart";
import { TimelineLegend } from "./legend";
import { SplitTimeline } from "./split";
import { chartAreaStyle, containerStyle } from "./styles";
import { useStreamingData } from "./use-streaming-data";

import type {
  TimelineChartType,
  TimelineView,
} from "../../../../../../../react/state/editor-context";
import type { SDCPN } from "@hashintel/petrinaut-core";

/** What the one chart's values are: token counts, firings, or the metric. */
const timelineYTitle = (view: TimelineView, sdcpn: SDCPN): string => {
  switch (view.kind) {
    case "per-place":
    case "per-type":
      return "Tokens";
    case "per-transition":
      return "Firings";
    case "metric":
      return (
        sdcpn.metrics?.find((metric) => metric.id === view.metricId)?.name ??
        "Metric"
      );
  }
};

/** The one-chart timeline: every series of the picked view on one plot. */
const SingleTimeline: React.FC<{
  chartType: Exclude<TimelineChartType, "split">;
  showLegend: boolean;
  paused: boolean;
}> = ({ chartType, showLegend, paused }) => {
  const {
    hiddenTimelineSeriesIds: hiddenSeries,
    setHiddenTimelineSeriesIds: setHiddenSeries,
    timelineView,
  } = use(EditorContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const source = use(ExecutionFrameSourceContext);

  const { store, metricError } = useStreamingData(source, { paused });

  return (
    <>
      {metricError ? (
        <span style={{ fontSize: 12, color: "#b91c1c" }}>{metricError}</span>
      ) : store.length === 0 || source.totalFrames === 0 ? (
        <span style={{ fontSize: 12, color: "#999" }}>
          No simulation data available
        </span>
      ) : (
        <>
          <UPlotChart
            className={chartAreaStyle}
            store={store}
            chartType={chartType}
            hiddenSeries={hiddenSeries}
            totalFrames={source.totalFrames}
            currentFrameIndex={source.currentFrameIndex}
            onScrub={source.scrubToFrame}
            paused={paused}
            yLabel={timelineYTitle(timelineView, petriNetDefinition)}
          />
          {showLegend && store.series.length > 1 && (
            <TimelineLegend
              series={store.series}
              hiddenSeries={hiddenSeries}
              onHiddenSeriesChange={setHiddenSeries}
            />
          )}
        </>
      )}
    </>
  );
};

export const SimulationTimeline: React.FC<{
  showLegend?: boolean;
}> = ({ showLegend = true }) => {
  const { timelineChartType: chartType } = use(EditorContext);

  // A closed bottom panel is moved off the viewport rather than unmounted, so
  // without this the timeline would go on reading frames and repainting a
  // chart nobody can see for as long as the run lasts.
  const containerRef = useRef<HTMLDivElement>(null);
  const onScreen = useElementOnScreen(containerRef);

  return (
    <div className={containerStyle} ref={containerRef}>
      {chartType === "split" ? (
        <SplitTimeline paused={!onScreen} />
      ) : (
        <SingleTimeline
          chartType={chartType}
          showLegend={showLegend}
          paused={!onScreen}
        />
      )}
    </div>
  );
};
