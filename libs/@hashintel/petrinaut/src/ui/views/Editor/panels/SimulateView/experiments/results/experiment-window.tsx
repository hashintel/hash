import { use } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  type ExperimentRecord,
  ExperimentsContext,
} from "../../../../../../../react/experiments/context";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import {
  isWindowOpen,
  type OpenWindowOf,
  windowKey,
} from "../../../../../../../react/state/open-windows";
import { useRevealInEditor } from "../../../../../../../react/state/use-reveal-in-editor";
import { useObjectView } from "../../../../../../object-views/use-object-view";
import {
  WindowBar,
  WindowCloseButton,
  WindowFrame,
  WindowGone,
} from "../../../../shared/window-frame";
import { useWindowBarProps } from "../../../../shared/window-frame/window-bar";
import { useWindow } from "../../../../shared/window-frame/window-host";
import {
  experimentChartScale,
  useExperimentMetricTile,
  useExperimentResultsModel,
} from "./experiment-results";
import { describeMetricView } from "./metric-timeline/describe-metric-view";
import { ExperimentMetricTimeline } from "./metric-timeline/experiment-metric-timeline";
import { MetricViewMenu } from "./metric-timeline/metric-view-menu";
import { ResultsView } from "./view-experiment-drawer/results-view";

import type { MetricTile } from "./metric-tiles";

/**
 * Shows the experiment in its panel in Simulate and closes the window, so
 * what the window showed is back in its place there.
 */
const ReturnToSimulateButton = ({ experimentId }: { experimentId: string }) => {
  const reveal = useRevealInEditor();
  const { close } = useWindow();
  return (
    <Button
      variant="ghost"
      size="sm"
      iconName="flask"
      aria-label="Return to Simulate"
      tooltip="Return to Simulate"
      onClick={() => {
        reveal({
          kind: "simulateView",
          mode: "experiments",
          itemId: experimentId,
        });
        close();
      }}
    />
  );
};

/**
 * The results of one experiment, filling its window. The view's header is
 * the window's title bar, with the window's two controls at its end.
 */
const ExperimentWindowContent = ({
  experiment,
}: {
  experiment: ExperimentRecord;
}) => {
  const { close } = useWindow();
  const barProps = useWindowBarProps();
  const model = useExperimentResultsModel(experiment, close);

  return (
    <ResultsView
      model={model}
      header={{
        props: barProps,
        controls: (
          <>
            <ReturnToSimulateButton experimentId={experiment.id} />
            <WindowCloseButton />
          </>
        ),
      }}
    />
  );
};

/**
 * An experiment in a window over the editor: the results view the panel in
 * Simulate shows, from the same record. The panel shows a placeholder while
 * the window is open. The window closes when the experiment is removed.
 */
export const ExperimentWindow = ({
  window,
}: {
  window: OpenWindowOf<"experiment">;
}) => {
  const { experiments } = use(ExperimentsContext);
  const experiment = experiments.find(({ id }) => id === window.experimentId);

  return experiment === undefined ? (
    <WindowGone />
  ) : (
    <WindowFrame label={experiment.name}>
      <ExperimentWindowContent experiment={experiment} />
    </WindowFrame>
  );
};

/**
 * Puts the card back in its experiment's results: in the experiment's own
 * window while that is open, which comes to the front, and in Simulate
 * otherwise.
 */
const ReturnCardButton = ({ experimentId }: { experimentId: string }) => {
  const { close } = useWindow();
  const { bringWindowToFront } = useEditorActions();
  const experimentKey = windowKey({ kind: "experiment", experimentId });
  const experimentInWindow = useEditorState((editor) =>
    isWindowOpen(editor.openWindows, experimentKey),
  );

  return experimentInWindow ? (
    <Button
      variant="ghost"
      size="sm"
      iconName="flask"
      aria-label="Return to experiment"
      tooltip="Return to experiment"
      onClick={() => {
        bringWindowToFront(experimentKey);
        close();
      }}
    />
  ) : (
    <ReturnToSimulateButton experimentId={experimentId} />
  );
};

// The plot's box is positioned, so its height is the window's less the bar
// and this inset whatever the plot holds, and the plot fills it.
const cardBodyStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
  overflow: "hidden",
});

const cardPlotStyle = css({
  position: "absolute",
  inset: "4",
});

/**
 * One metric of the experiment, filling its window: the chart a card of the
 * results draws, at the window's size. The view choice is the window's
 * entry: the card's own, which the card takes back, or a plugin's.
 */
const ExperimentCardWindowContent = ({
  experiment,
  tile,
  window,
}: {
  experiment: ExperimentRecord;
  tile: MetricTile;
  window: OpenWindowOf<"experiment-card">;
}) => {
  const { updateWindow } = useEditorActions();
  const settings = window.view;
  const view = describeMetricView(settings, tile.outputType);
  const viewRef = useObjectView(tile.item);

  return (
    <>
      <WindowBar
        title={tile.title}
        subtitle={[experiment.name, tile.metricName, view]
          .filter((part) => part !== null)
          .join(" · ")}
        actions={
          <>
            <MetricViewMenu
              outputType={tile.outputType}
              value={settings}
              onChange={(next) => updateWindow({ ...window, view: next })}
            />
            <ReturnCardButton experimentId={experiment.id} />
          </>
        }
      />
      <div ref={viewRef} className={cardBodyStyle}>
        <div className={cardPlotStyle}>
          <ExperimentMetricTimeline
            frames={tile.frames}
            settings={settings}
            expectedOutputType={tile.outputType}
            {...experimentChartScale(experiment)}
            plotHeight="fill"
          />
        </div>
      </div>
    </>
  );
};

/** The card of the experiment's results that charts this metric, if it has one. */
const ExperimentCard = ({
  experiment,
  window,
}: {
  experiment: ExperimentRecord;
  window: OpenWindowOf<"experiment-card">;
}) => {
  const tile = useExperimentMetricTile(experiment, window.metricId);

  return tile === undefined ? (
    <WindowGone />
  ) : (
    <WindowFrame label={`${tile.title} of ${experiment.name}`}>
      <ExperimentCardWindowContent
        experiment={experiment}
        tile={tile}
        window={window}
      />
    </WindowFrame>
  );
};

/**
 * One metric card of an experiment in a window over the editor, from the
 * same record as the card in the results, whose cell shows a placeholder
 * meanwhile. The window closes when the experiment is removed.
 */
export const ExperimentCardWindow = ({
  window,
}: {
  window: OpenWindowOf<"experiment-card">;
}) => {
  const { experiments } = use(ExperimentsContext);
  const experiment = experiments.find(({ id }) => id === window.experimentId);

  return experiment === undefined ? (
    <WindowGone />
  ) : (
    <ExperimentCard experiment={experiment} window={window} />
  );
};
