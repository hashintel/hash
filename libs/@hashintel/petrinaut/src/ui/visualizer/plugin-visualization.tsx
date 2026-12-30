/**
 * Draws one of a net's visualizers through the plugin the visualizer names.
 * The plugin reads the code and draws on a canvas. This side finds the
 * plugin, has its picture draw the state in view, and says so where the plugin
 * is not there to draw.
 */
import { css } from "@hashintel/ds-helpers/css";

import {
  useVisualizerPlugin,
  type VisualizerPlugin,
} from "../plugins/visualizer-plugins";
import { PluginPicture } from "./plugin-visualization/plugin-picture";
import { VisualizerLoading } from "./visualizer-loading";

import type { VisualizedNet } from "./net-state";
import type { VisualizerSize } from "./place-state-visualization/render-visualizer-hir";

const absentStyle = css({
  padding: "[12px]",
  color: "neutral.fg.subtle",
  textStyle: "xs",
});

/** Why no plugin draws a visualizer, and what brings the picture back. */
const describeAbsentPlugin = (
  pluginId: string,
  plugin: Exclude<VisualizerPlugin, { status: "running" | "starting" }>,
): string => {
  switch (plugin.status) {
    case "missing":
      return `This visualizer is drawn by the plugin ${pluginId}, which this editor does not have.`;
    case "off":
      return `This visualizer is drawn by the ${plugin.name} plugin, which is switched off. Switch it on under User settings, Plugins.`;
    case "failed":
      return `This visualizer is drawn by the ${plugin.name} plugin, which stopped on an error. Switch it off and on under User settings, Plugins.`;
    case "none":
      return `This visualizer names the ${plugin.name} plugin, which draws no visualizers.`;
  }
};

interface PluginVisualizationProps {
  /** The id of the plugin the visualizer names. */
  pluginId: string;
  /** The net to draw, as the simulator is given it. */
  net: VisualizedNet;
  /** The visualizer's code, in the plugin's language. */
  code: string;
  /**
   * The component instances that lead from the root net to the state drawn:
   * empty for the root net, `null` for a component nothing instantiates.
   */
  path: readonly string[] | null;
  size: VisualizerSize;
}

export const PluginVisualization: React.FC<PluginVisualizationProps> = ({
  pluginId,
  net,
  code,
  path,
  size,
}) => {
  const plugin = useVisualizerPlugin(pluginId);

  if (plugin.status === "starting") {
    return <VisualizerLoading />;
  }
  if (plugin.status !== "running") {
    return (
      <div role="status" className={absentStyle}>
        {describeAbsentPlugin(pluginId, plugin)}
      </div>
    );
  }
  return (
    <PluginPicture
      pluginId={pluginId}
      pluginName={plugin.name}
      visualizer={plugin.visualizer}
      net={net}
      code={code}
      path={path}
      size={size}
    />
  );
};
