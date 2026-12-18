/**
 * The plugins that draw a net's visualizers, as the editor reads them: the
 * ones a new visualizer can be given to, and the one a visualizer of the
 * document names.
 */

import {
  usePluginStatuses,
  useRunningPluginsSelector,
} from "./running-plugins";

import type { PluginVisualizer } from "./plugin-visualizer";
import type { RunningPlugin } from "./running-plugins";

const providesVisualizer = ({ manifest, contributions }: RunningPlugin) =>
  manifest.visualizer === true && contributions.visualizer !== undefined;

/** A plugin that draws visualizers, as a menu lists it. */
export interface VisualizerPluginEntry {
  readonly id: string;
  readonly name: string;
  /** The code a new visualizer of the plugin starts with. */
  readonly template: string;
}

/**
 * The running plugins that draw visualizers, in the host's order. A new
 * visualizer can be given to any of them.
 */
export const useVisualizerPlugins = (): readonly VisualizerPluginEntry[] => {
  // Selected as text, so a plugin that publishes its contributions again
  // re-renders none of the list's readers.
  const selected = useRunningPluginsSelector((running) =>
    JSON.stringify(
      running
        .filter(providesVisualizer)
        .map(({ manifest, contributions }): VisualizerPluginEntry => ({
          id: manifest.id,
          name: manifest.name,
          template: contributions.visualizer?.template ?? "",
        })),
    ),
  );
  return JSON.parse(selected) as VisualizerPluginEntry[];
};

/**
 * Where the plugin a visualizer names stands.
 *
 * - `running`: it draws the visualizer.
 * - `starting`: it is switched on and has not published its visualizer yet.
 * - `off`, `failed`: the editor has it, and it does not run.
 * - `none`: the editor has it, and it draws no visualizer.
 * - `missing`: the editor has no plugin of that id.
 */
export type VisualizerPlugin =
  | {
      readonly status: "running";
      readonly name: string;
      readonly visualizer: PluginVisualizer;
    }
  | { readonly status: "starting"; readonly name: string }
  | { readonly status: "off" | "failed" | "none"; readonly name: string }
  | { readonly status: "missing" };

/** The plugin that draws the visualizers naming `pluginId`. */
export const useVisualizerPlugin = (pluginId: string): VisualizerPlugin => {
  const visualizer = useRunningPluginsSelector(
    (running) =>
      running.find(
        (plugin) =>
          plugin.manifest.id === pluginId && providesVisualizer(plugin),
      )?.contributions.visualizer,
  );
  const entry = usePluginStatuses().find(
    ({ plugin }) => plugin.manifest.id === pluginId,
  );

  if (!entry) {
    return { status: "missing" };
  }
  const { manifest } = entry.plugin;
  if (entry.status !== "on") {
    return { status: entry.status, name: manifest.name };
  }
  if (manifest.visualizer !== true) {
    return { status: "none", name: manifest.name };
  }
  return visualizer
    ? { status: "running", name: manifest.name, visualizer }
    : { status: "starting", name: manifest.name };
};

/**
 * The code a visualizer drawn by `pluginId` starts with. `undefined` where
 * the plugin does not run or offers none, and for a visualizer that names no
 * plugin.
 */
export const useVisualizerTemplate = (
  pluginId: string | undefined,
): string | undefined =>
  useRunningPluginsSelector(
    (running) =>
      running.find(
        (plugin) =>
          plugin.manifest.id === pluginId && providesVisualizer(plugin),
      )?.contributions.visualizer?.template,
  );
