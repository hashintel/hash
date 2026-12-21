import { useId } from "react";
import {
  Panel,
  type Layout,
  type LayoutChangedMeta,
} from "react-resizable-panels";

import { css, cva } from "@hashintel/ds-helpers/css";

import { useUserSettingsFields } from "../../../../../../../react/state/user-settings-context";
import { EdgeSeparator } from "../../../../../../resize/edge-separator";
import { grabSize } from "../../../../../../resize/edge-separator-style";
import { ResizeGroup } from "../../../../../../resize/resize-group";
import { OpenNetPicture } from "../../../../shared/open-net-picture";
import { EventTimeline } from "./run-timeline";
import { useTimelineVisualizer } from "./shared/use-timeline-visualizer";

const groupStyle = css({
  height: "[100%]",
  minHeight: "[0]",
});

// The separator's strip shows two pixels either side of the pane's border,
// which is inside the pane's size: just right of the line beside the chart,
// just under it below the chart.
const picturePaneStyle = cva({
  base: {
    padding: "[6px]",
    borderColor: "neutral.bd.subtle",
    borderStyle: "solid",
    borderWidth: "[0]",
  },
  variants: {
    layout: {
      side: { borderLeftWidth: "[1px]" },
      stacked: { borderTopWidth: "[1px]" },
    },
  },
});

/** The smallest the chart and the picture get along the split, in pixels. */
const minSizes = {
  side: { chart: 240, picture: 160 },
  stacked: { chart: 72, picture: 72 },
} as const;

/**
 * The Timeline tab of a run: the chart, and beside it or under it the
 * picture the open net's picked visualizer draws of the state at the
 * playhead. The line between the two can be dragged, and the share the
 * picture takes is a saved setting, one for both layouts.
 *
 * The chart is alone when the open net has no visualizer, the layout hides
 * it, or Play computed a Stochastic simulation, which has no one state.
 */
export const VisualizedEventTimeline: React.FC = () => {
  const { drawn } = useTimelineVisualizer();
  const { timelineVisualizerShare, setTimelineVisualizerShare } =
    useUserSettingsFields(
      "timelineVisualizerShare",
      "setTimelineVisualizerShare",
    );
  const pictureId = useId();

  if (!drawn) {
    return <EventTimeline />;
  }
  const { visualizer, layout } = drawn;

  /**
   * A drag ends: the share is saved. A layout the library changed by itself,
   * as when the panel gets too small for both panes, is not what the user
   * chose.
   */
  const saveShare = (
    sizes: Layout,
    { isUserInteraction }: LayoutChangedMeta,
  ) => {
    const share = sizes[pictureId];
    if (isUserInteraction && share !== undefined) {
      setTimelineVisualizerShare(Math.round(share * 10) / 10);
    }
  };

  return (
    <ResizeGroup
      // The two layouts split along different axes, each with sizes of its
      // own: a group starts afresh on the other one.
      key={layout}
      className={groupStyle}
      orientation={layout === "side" ? "horizontal" : "vertical"}
      resizeTargetMinimumSize={grabSize}
      onLayoutChanged={saveShare}
    >
      <Panel style={{ overflow: "hidden" }} minSize={minSizes[layout].chart}>
        <EventTimeline />
      </Panel>
      <EdgeSeparator
        edge={layout === "side" ? "left" : "top"}
        label="Resize the visualizer"
        paintsBorder
      />
      <Panel
        id={pictureId}
        className={picturePaneStyle({ layout })}
        style={{ overflow: "hidden" }}
        defaultSize={`${timelineVisualizerShare}%`}
        minSize={minSizes[layout].picture}
      >
        <OpenNetPicture visualizer={visualizer} />
      </Panel>
    </ResizeGroup>
  );
};
