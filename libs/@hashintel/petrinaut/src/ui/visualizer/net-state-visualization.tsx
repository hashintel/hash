/**
 * Draws the state of a whole net through the code of one of the net's own
 * visualizers: the root net's, or a component's for one of its instances.
 * The counterpart of `PlaceStateVisualization`, which draws one place.
 */
import { Suspense, use, useDeferredValue } from "react";

import { css } from "@hashintel/ds-helpers/css";
import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { useExecutableDefinition } from "../../react/document/use-executable-definition";
import { ExecutionFrameSourceContext } from "../../react/execution-frame/context";
import { useNetStateReader, type VisualizedNet } from "./net-state";
import {
  renderVisualizerHir,
  type VisualizerSize,
} from "./place-state-visualization/render-visualizer-hir";
import { useVisualizerHir } from "./place-state-visualization/use-visualizer-hir";
import { VisualizerErrorBoundary } from "./place-state-visualization/visualizer-error-boundary";
import { PluginVisualization } from "./plugin-visualization";
import { VisualizerLoading } from "./visualizer-loading";

const visualizerErrorStyle = css({
  padding: "[12px]",
  color: "[#d32f2f]",
  textStyle: "xs",
  whiteSpace: "pre-wrap",
});

interface NetStateVisualizationProps {
  /**
   * The net to draw, as the simulator is given it: the root net, or the
   * component an instance runs.
   */
  net: VisualizedNet;
  /** The code of the visualizer to draw, one of the net's own. */
  code: string;
  /**
   * The id of the plugin that draws the visualizer, as the visualizer names
   * it. Without it the editor draws the code itself.
   */
  plugin?: string;
  /**
   * The component instances that lead from the root net to the state drawn:
   * empty for the root net. `null` draws the net holding no token, as a
   * component nothing instantiates does.
   */
  path: readonly string[] | null;
  size: VisualizerSize;
}

/**
 * The picture itself: the visualizer lowered by the language worker and
 * interpreted here for the state on screen. No code from the net runs; a
 * visualizer that does not lower shows its first diagnostic instead.
 */
const NetVisualizerPicture: React.FC<
  Omit<NetStateVisualizationProps, "plugin">
> = ({ net, path, code, size }) => {
  const { extensions } = use(SDCPNContext);
  const definition = useExecutableDefinition();
  const hir = useVisualizerHir(
    code,
    buildNetVisualizerContext(definition, net, extensions),
  );
  // The frame being shown: the current one of a run, or none before one.
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  const state = useNetStateReader(
    net,
    path,
  )(totalFrames > 0 ? currentFrameReader : null);

  if (!hir.ok) {
    return (
      <div className={visualizerErrorStyle}>
        {hir.diagnostics[0]?.message ?? "This visualizer cannot be drawn."}
      </div>
    );
  }
  if (!state.ok) {
    return <div className={visualizerErrorStyle}>{state.message}</div>;
  }
  return renderVisualizerHir(
    hir.view,
    { places: state.places },
    state.parameters,
    size,
  );
};

/**
 * Renders one of a net's visualizers from simulation frame data, falling
 * back to the initial marking when no simulation has run. A visualizer that
 * names a plugin is drawn by that plugin, which is given empty code as any
 * other. The editor itself draws nothing for empty code.
 */
export const NetStateVisualization: React.FC<NetStateVisualizationProps> = ({
  net,
  code: latestCode,
  plugin,
  path,
  size,
}) => {
  const code = useDeferredValue(latestCode);
  if (!code && plugin === undefined) {
    return null;
  }

  return (
    <>
      <Suspense fallback={<VisualizerLoading />}>
        <VisualizerErrorBoundary resetKey={code}>
          {plugin === undefined ? (
            <NetVisualizerPicture
              net={net}
              path={path}
              code={code}
              size={size}
            />
          ) : (
            <PluginVisualization
              pluginId={plugin}
              net={net}
              path={path}
              code={code}
              size={size}
            />
          )}
        </VisualizerErrorBoundary>
      </Suspense>
      {code !== latestCode ? <VisualizerLoading /> : null}
    </>
  );
};
