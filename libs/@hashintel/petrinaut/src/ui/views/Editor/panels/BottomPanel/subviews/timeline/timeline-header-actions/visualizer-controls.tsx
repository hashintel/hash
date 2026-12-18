import { Button, SegmentedControl } from "@hashintel/ds-components";

import { useSDCPNState } from "../../../../../../../../react/document/sdcpn-context";
import { useAddOpenNetVisualizer } from "../../../../../../../../react/editing/use-add-open-net-visualizer";
import { useEditorActions } from "../../../../../../../../react/state/editor-context";
import { useOpenNetVisualizers } from "../../../../../../../../react/state/use-open-net-visualizers";
import {
  useUserSettingsFields,
  type TimelineVisualizerLayout,
} from "../../../../../../../../react/state/user-settings-context";
import { useTimelineVisualizer } from "../shared/use-timeline-visualizer";
import { NetVisualizerPicker } from "./net-visualizer-picker";

// Words, where no icon says beside from under.
const layoutItems: {
  value: TimelineVisualizerLayout;
  label: string;
  tooltip: string;
}[] = [
  { value: "hidden", label: "Off", tooltip: "Hide the visualizer" },
  { value: "side", label: "Side", tooltip: "Visualizer beside the chart" },
  { value: "stacked", label: "Below", tooltip: "Visualizer under the chart" },
];

/**
 * What the Timeline tab's header says of the open net's visualizers: which
 * one is drawn, where, and a way to its code, which opens the visualizer. A
 * net with none gets a button that adds one.
 */
export const TimelineVisualizerControls: React.FC = () => {
  const { offered, layout, drawn } = useTimelineVisualizer();
  const { shown } = useOpenNetVisualizers();
  const readonly = useSDCPNState((document) => document.readonly);
  const { setTimelineVisualizerLayout } = useUserSettingsFields(
    "setTimelineVisualizerLayout",
  );
  const { selectItem } = useEditorActions();
  const addVisualizer = useAddOpenNetVisualizer();

  if (!offered) {
    return null;
  }
  if (!shown) {
    return (
      <Button
        size="xs"
        variant="ghost"
        tone="neutral"
        iconName="plus"
        disabled={readonly}
        tooltip="Draw the state of this net beside the chart"
        onClick={() => {
          // The new visualizer is what the click asked to see.
          if (addVisualizer() !== null && layout === "hidden") {
            setTimelineVisualizerLayout("side");
          }
        }}
      >
        Visualizer
      </Button>
    );
  }

  return (
    <>
      {drawn ? (
        <>
          <NetVisualizerPicker />
          <Button
            size="xs"
            variant="ghost"
            aria-label="Edit the visualizer's code"
            tooltip="Edit the visualizer's code"
            iconName="code"
            onClick={() => selectItem({ type: "visualizer", id: shown.id })}
          />
        </>
      ) : null}
      <SegmentedControl
        size="xs"
        aria-label="Where the visualizer is drawn"
        value={layout}
        items={layoutItems}
        onChange={(value) =>
          setTimelineVisualizerLayout(value as TimelineVisualizerLayout)
        }
      />
    </>
  );
};
