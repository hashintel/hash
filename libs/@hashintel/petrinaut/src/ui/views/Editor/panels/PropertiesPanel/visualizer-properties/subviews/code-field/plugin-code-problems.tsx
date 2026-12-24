import { Suspense } from "react";

import { useOpenExecutableNet } from "../../../../../../../../react/document/use-composition-state";
import { CodeProblems } from "../../../../../../../monaco/code-problems";
import { useVisualizerPlugin } from "../../../../../../../plugins/visualizer-plugins";
import { usePluginCompilation } from "../../../../../../../visualizer/use-plugin-compilation";

import type { CodeProblem } from "../../../../../../../monaco/code-problems";
import type {
  PluginVisualizer,
  VisualizerCompilation,
} from "../../../../../../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../../../../../../../visualizer/net-state";

interface CodeOfPlugin {
  /** The path of the code field's editor. */
  path: string;
  code: string;
}

const problemsOf = (
  compilation: VisualizerCompilation<unknown>,
): readonly CodeProblem[] =>
  compilation.ok
    ? (compilation.warnings ?? []).map(({ message, span }) => ({
        message,
        span,
        severity: "warning",
      }))
    : compilation.diagnostics;

/** Suspends while the plugin reads the code, which its picture asks for too: one reading serves both. */
const ReadProblems: React.FC<
  CodeOfPlugin & { visualizer: PluginVisualizer; net: VisualizedNet }
> = ({ visualizer, net, path, code }) => {
  const problems = problemsOf(usePluginCompilation(visualizer, net, code));

  return problems.length === 0 ? null : (
    <CodeProblems path={path} owner="visualizer-plugin" problems={problems} />
  );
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
