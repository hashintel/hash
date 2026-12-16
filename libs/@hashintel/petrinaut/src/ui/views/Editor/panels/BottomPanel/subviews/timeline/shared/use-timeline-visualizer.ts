import { use } from "react";

import { useSDCPNState } from "../../../../../../../../react/document/sdcpn-context";
import { SimulationContext } from "../../../../../../../../react/simulation/context";
import {
  useOpenNetVisualizers,
  useOpenVisualizer,
} from "../../../../../../../../react/state/use-open-net-visualizers";
import { useUserSettingsFields } from "../../../../../../../../react/state/user-settings-context";

import type { TimelineVisualizerLayout } from "../../../../../../../../react/state/user-settings-context";
import type { NetVisualizer } from "@hashintel/petrinaut-core";

export type TimelineVisualizer = {
  /**
   * Whether the Timeline tab has a visualizer to offer at all. Visualizers
   * belong to the token types extension, and a picture is of one run: a
   * Stochastic simulation has many. A visualizer that is open already has
   * its picture above the tab, in place of the canvas, so the tab offers
   * none beside its chart.
   */
  offered: boolean;
  /** The saved layout, which a net without a visualizer does not use. */
  layout: TimelineVisualizerLayout;
  /**
   * The visualizer drawn beside the chart, and where: undefined when none is
   * offered, the open net has none, or the layout hides it.
   */
  drawn:
    | {
        visualizer: NetVisualizer;
        layout: Exclude<TimelineVisualizerLayout, "hidden">;
      }
    | undefined;
};

/** What the Timeline tab shows of the open net's visualizers. */
export const useTimelineVisualizer = (): TimelineVisualizer => {
  const { mode } = use(SimulationContext);
  const colors = useSDCPNState((document) => document.extensions.colors);
  const { shown } = useOpenNetVisualizers();
  const openVisualizer = useOpenVisualizer();
  const { timelineVisualizerLayout: layout } = useUserSettingsFields(
    "timelineVisualizerLayout",
  );
  const offered =
    colors && mode !== "stochastic" && openVisualizer === undefined;

  return {
    offered,
    layout,
    drawn:
      offered && shown && layout !== "hidden"
        ? { visualizer: shown, layout }
        : undefined,
  };
};
