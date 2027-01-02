/**
 * @layerRoot ui.views.editor.simulate.experiments.results
 * @role The drawer that shows one experiment: its status, the sweep's surface and navigator, its metric cards and the study that drives it
 *
 * Other blocks import this file, and `experiment-window.tsx` for the same
 * view, or one of its metric cards, in a window over the editor. Inside,
 * `experiment-results.tsx` reads the record and builds a `ResultsModel` (`results-model.ts`),
 * `view-experiment-drawer/results-view.tsx` renders that model and reads no
 * record, and `drawer-frame.tsx` is the frame the view is laid out in.
 */
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import {
  isWindowOpen,
  type OpenWindowOf,
  windowKey,
} from "../../../../../../../react/state/open-windows";
import { windowOrigin } from "../../../../shared/window-frame/window-origin";
import { WindowPlaceholder } from "../../../../shared/window-placeholder";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "../../shared/simulation-panel";
import { useExperimentResultsModel } from "./experiment-results";
import { ResultsView } from "./view-experiment-drawer/results-view";

import type { ExperimentRecord } from "../../../../../../../react/experiments/context";

/**
 * Opens the experiment in a window that stays over the editor in every
 * mode. The panel then shows a placeholder in its place.
 */
const OpenInWindowButton = ({ experimentId }: { experimentId: string }) => {
  const { openWindow } = useEditorActions();
  return (
    <Button
      variant="ghost"
      size="sm"
      iconName="externalLink"
      aria-label="Open experiment in a window"
      tooltip="Open experiment in a window"
      onClick={() => openWindow({ kind: "experiment", experimentId })}
    />
  );
};

const windowOf = (
  experiment: ExperimentRecord,
): OpenWindowOf<"experiment"> => ({
  kind: "experiment",
  experimentId: experiment.id,
});

// The placeholder fills the panel under its header.
const inWindowBodyStyle = css({
  height: "full",
});

/**
 * The experiment's panel while the experiment is open in a window: its
 * name, and a placeholder where the results are. The results are computed
 * once, by the window.
 */
const ExperimentInWindowPanel = ({
  experiment,
  onClose,
}: {
  experiment: ExperimentRecord;
  onClose: () => void;
}) => {
  const key = windowKey(windowOf(experiment));
  return (
    <SimulationPanel title={experiment.name} onClose={onClose}>
      <SimulationPanel.Header />
      <SimulationPanel.Body scrollable={false}>
        <div className={inWindowBodyStyle} {...windowOrigin(key)}>
          <WindowPlaceholder
            windowKey={key}
            message="This experiment is open in a window"
          />
        </div>
      </SimulationPanel.Body>
    </SimulationPanel>
  );
};

const ExperimentPanel = ({
  experiment,
  onClose,
}: {
  experiment: ExperimentRecord;
  onClose: () => void;
}) => {
  const model = useExperimentResultsModel(experiment, onClose);
  return (
    <ResultsView
      model={model}
      panel={{
        onClose,
        controls: <OpenInWindowButton experimentId={experiment.id} />,
        body: windowOrigin(windowKey(windowOf(experiment))),
      }}
    />
  );
};

const InlineExperiment = ({
  experiment,
  onClose,
}: {
  experiment: ExperimentRecord;
  onClose: () => void;
}) => <ResultsView model={useExperimentResultsModel(experiment, onClose)} />;

/**
 * One experiment in the panel. While it is open in a window the panel shows
 * a placeholder in its place, so the results are on screen once.
 */
const ExperimentDrawer = ({
  experiment,
  onClose,
  presentation,
}: {
  experiment: ExperimentRecord;
  onClose: () => void;
  presentation: "panel" | "inline";
}) => {
  const inWindow = useEditorState((editor) =>
    isWindowOpen(editor.openWindows, windowKey(windowOf(experiment))),
  );
  if (presentation === "inline") {
    return <InlineExperiment experiment={experiment} onClose={onClose} />;
  }
  return inWindow ? (
    <ExperimentInWindowPanel experiment={experiment} onClose={onClose} />
  ) : (
    <ExperimentPanel experiment={experiment} onClose={onClose} />
  );
};

export const ViewExperimentDrawer = ({
  onClose,
  experiment,
  presentation = "panel",
}: {
  onClose: () => void;
  experiment: ExperimentRecord | undefined;
  presentation?: "panel" | "inline";
}) => (
  <SimulationPanelPresence>
    {experiment ? (
      <ExperimentDrawer
        experiment={experiment}
        onClose={onClose}
        presentation={presentation}
      />
    ) : null}
  </SimulationPanelPresence>
);
