import {
  ExperimentCardWindow,
  ExperimentWindow,
} from "../../panels/SimulateView/experiments/results/experiment-window";

import type { WindowKinds } from "./window-kind";

/**
 * The table of kinds: what draws a window of each kind, and how large one
 * opens. A kind is added as a key of `WindowTargets` in the editor's state
 * and a row here.
 */
export const windowKinds: WindowKinds = {
  experiment: {
    Component: ExperimentWindow,
    size: { width: 720, height: 560 },
    minSize: { width: 420, height: 320 },
  },
  "experiment-card": {
    Component: ExperimentCardWindow,
    size: { width: 480, height: 380 },
    minSize: { width: 320, height: 320 },
  },
};
