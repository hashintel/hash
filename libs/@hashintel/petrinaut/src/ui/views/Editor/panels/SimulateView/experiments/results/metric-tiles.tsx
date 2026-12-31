/**
 * The metric timeline cards of a results surface, in one fixed grid with
 * whatever cards follow them. Every card is the same height whatever it
 * draws, so changing a chart's view moves nothing around it, and before any
 * frame has arrived the cards are stable shells per configured metric, so
 * the first data causes no layout shift. The one thing that resizes a card
 * is its Enlarge button: the card then spans the grid's full row at twice
 * the row height, the cards after it fill the cells its row has left, and
 * the rest move below. A card also opens in a window of its own, with the
 * view it has then. Its cell keeps its place and shows a placeholder until
 * the window closes, and the card then draws the view the window had.
 */
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import {
  findWindow,
  type OpenWindowOf,
  windowKey,
} from "../../../../../../../react/state/open-windows";
import { cardChoiceOf } from "../../../../../../../react/state/results-choices";
import { useObjectView } from "../../../../../../object-views/use-object-view";
import { WindowPlaceholder } from "../../../../shared/window-placeholder";
import { ChartCard, ChartCardGrid, type ChartCardTone } from "./chart-card";
import {
  CHART_CARD_GRID_GAP,
  CHART_CARD_MIN_WIDTH,
  METRIC_PLOT_HEIGHT,
  chartCardBodyHeight,
  chartCardHeight,
} from "./chart-card-layout";
import { describeMetricView } from "./metric-timeline/describe-metric-view";
import { ExperimentMetricTimeline } from "./metric-timeline/experiment-metric-timeline";
import { MetricViewMenu } from "./metric-timeline/metric-view-menu";

import type {
  MonteCarloUserDefinedMetricFrame,
  SelectionItem,
} from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

/** One metric timeline card. */
export type MetricTile = {
  id: string;
  /** The card's title: the metric's label, or what point the chart describes. */
  title: string;
  /**
   * The metric's name, put before the view description in the subtitle when
   * the title says something else; null when the title is the metric.
   */
  metricName: string | null;
  /** The metric of the net it charts; null for a metric of the experiment alone. */
  item: SelectionItem | null;
  frames: readonly MonteCarloUserDefinedMetricFrame[];
  outputType: MonteCarloUserDefinedMetricFrame["outputType"];
};

const largeTileStyle = css({
  gridColumn: "[1 / -1]",
  gridRow: "[span 2]",
});

/**
 * One card. It reads its own view choice and size, so changing either
 * renders this card alone. Large spans the grid's full row and two of its
 * rows. While it is open in a window the view is the window's, and the card
 * shows a placeholder in its cell.
 */
const MetricTileCard = ({
  experimentId,
  tile,
  timeDomain,
  contentEpoch,
  largePlotHeight,
  tone,
}: {
  experimentId: string;
  tile: MetricTile;
  timeDomain: readonly [number, number];
  contentEpoch: string;
  largePlotHeight: number;
  tone: ChartCardTone;
}) => {
  const { chooseCard, openWindow } = useEditorActions();
  const inWindow = useEditorState((editor) =>
    findWindow(
      editor.openWindows,
      "experiment-card",
      (window) =>
        window.experimentId === experimentId && window.metricId === tile.id,
    ),
  );
  const chosen = useEditorState((editor) =>
    cardChoiceOf(editor.resultsChoices, experimentId, tile.id),
  );
  const settings = inWindow?.view ?? chosen.view;
  const { large } = chosen;
  const view = describeMetricView(settings, tile.outputType);
  const tilePlotHeight = large ? largePlotHeight : METRIC_PLOT_HEIGHT;
  const sizeLabel = large ? "Shrink" : "Enlarge";
  const cardWindow: OpenWindowOf<"experiment-card"> = {
    kind: "experiment-card",
    experimentId,
    metricId: tile.id,
    view: settings,
  };
  const key = windowKey(cardWindow);
  const viewRef = useObjectView(tile.item);

  return (
    <ChartCard
      ref={viewRef}
      title={tile.title}
      subtitle={
        tile.metricName === null ? view : `${tile.metricName} · ${view}`
      }
      actions={
        inWindow === undefined ? (
          <>
            <MetricViewMenu
              outputType={tile.outputType}
              value={settings}
              onChange={(next) =>
                chooseCard(experimentId, tile.id, { view: next })
              }
            />
            <Button
              iconName="externalLink"
              variant="ghost"
              size="sm"
              aria-label={`Open card in a window: ${tile.title}`}
              tooltip="Open card in a window"
              onClick={() => openWindow(cardWindow)}
            />
            <Button
              iconName={large ? "collapse" : "expand"}
              variant="ghost"
              size="sm"
              aria-pressed={large}
              aria-label={sizeLabel}
              tooltip={sizeLabel}
              onClick={() =>
                chooseCard(experimentId, tile.id, { large: !large })
              }
            />
          </>
        ) : null
      }
      bodyHeight={tilePlotHeight}
      tone={tone}
      className={large ? largeTileStyle : undefined}
      data-window-origin={key}
    >
      {inWindow === undefined ? (
        <ExperimentMetricTimeline
          frames={tile.frames}
          settings={settings}
          expectedOutputType={tile.outputType}
          timeDomain={timeDomain}
          contentEpoch={contentEpoch}
          plotHeight={tilePlotHeight}
        />
      ) : (
        <WindowPlaceholder
          windowKey={key}
          message="This chart is open in a window"
        />
      )}
    </ChartCard>
  );
};

export const MetricTiles = ({
  experimentId,
  tiles,
  timeDomain,
  contentEpoch,
  tone,
  children,
}: {
  /** The experiment the tiles chart; a card opens in a window as a card of it. */
  experimentId: string;
  tiles: readonly MetricTile[];
  timeDomain: readonly [number, number];
  /**
   * Identity of what the frames represent (a selection key). A change fades
   * the previous picture out inside each plot instead of cutting to the
   * sparse new stream.
   */
  contentEpoch: string;
  tone: ChartCardTone;
  /** Cards after the timelines, in the same grid. */
  children?: ReactNode;
}) => {
  const rowHeight = chartCardHeight({ bodyHeight: METRIC_PLOT_HEIGHT });
  // Two rows and the gap between them, less the card's own chrome.
  const largePlotHeight = chartCardBodyHeight(
    2 * rowHeight + CHART_CARD_GRID_GAP,
  );

  return (
    <ChartCardGrid minColumnWidth={CHART_CARD_MIN_WIDTH} rowHeight={rowHeight}>
      {tiles.map((tile) => (
        <MetricTileCard
          key={tile.id}
          experimentId={experimentId}
          tile={tile}
          timeDomain={timeDomain}
          contentEpoch={contentEpoch}
          largePlotHeight={largePlotHeight}
          tone={tone}
        />
      ))}
      {children}
    </ChartCardGrid>
  );
};
