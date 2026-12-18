import { Suspense } from "react";

import { useOpenExecutableNet } from "../../../../../../../../react/document/use-composition-state";
import { CodeProblems } from "../../../../../../../monaco/code-problems";
import { useVisualizerPlugin } from "../../../../../../../plugins/visualizer-plugins";
import { usePluginCompilation } from "../../../../../../../visualizer/use-plugin-compilation";

import type { PluginVisualizer } from "../../../../../../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../../../../../../../visualizer/net-state";

interface CodeOfPlugin {
  /** The path of the code field's editor. */
  path: string;
  code: string;
}

/** Suspends while the plugin reads the code, which its picture asks for too: one reading serves both. */
const ReadProblems: React.FC<
  CodeOfPlugin & { visualizer: PluginVisualizer; net: VisualizedNet }
> = ({ visualizer, net, path, code }) => {
  const compilation = usePluginCompilation(visualizer, net, code);

  return compilation.diagnostics ? (
    <CodeProblems
      path={path}
      owner="visualizer-plugin"
      problems={compilation.diagnostics}
    />
  ) : null;
};

/**
 * Marks in the code field what a plugin finds wrong with the code of a
 * visualizer it draws. A plugin that does not run marks nothing.
 */
export const PluginCodeProblems: React.FC<
  CodeOfPlugin & { pluginId: string }
> = ({ pluginId, path, code }) => {
  const plugin = useVisualizerPlugin(pluginId);
  const net = useOpenExecutableNet();

  return plugin.status === "running" && net ? (
    <Suspense fallback={null}>
      <ReadProblems
        visualizer={plugin.visualizer}
        net={net}
        path={path}
        code={code}
      />
    </Suspense>
  ) : null;
};
