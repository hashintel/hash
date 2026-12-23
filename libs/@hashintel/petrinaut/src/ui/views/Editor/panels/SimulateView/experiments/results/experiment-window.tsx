import { use } from "react";

import { Button } from "@hashintel/ds-components";

import {
  type ExperimentRecord,
  ExperimentsContext,
} from "../../../../../../../react/experiments/context";
import { useRevealInEditor } from "../../../../../../../react/state/use-reveal-in-editor";
import {
  WindowCloseButton,
  WindowFrame,
  WindowGone,
} from "../../../../shared/window-frame";
import { useWindowBarProps } from "../../../../shared/window-frame/window-bar";
import { useWindow } from "../../../../shared/window-frame/window-host";
import { useExperimentResultsModel } from "./experiment-results";
import { ResultsView } from "./view-experiment-drawer/results-view";

import type { OpenWindowOf } from "../../../../../../../react/state/open-windows";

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
