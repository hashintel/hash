/**
 * Draws the state of a whole net through the code of one of the net's own
 * visualizers: the root net's, or a component's for one of its instances.
 * The counterpart of `PlaceStateVisualization`, which draws one place.
 */
import { Suspense, use, useDeferredValue, type ReactNode } from "react";

import { css } from "@hashintel/ds-helpers/css";
import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../react/document/sdcpn-context";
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

/** Says in place of the picture why there is none. */
const PictureProblem: React.FC<{ message: string }> = ({ message }) => (
  <div className={visualizerErrorStyle}>{message}</div>
);

/**
 * One frame of the picture, or what its code failed on. The failure is of
 * the state shown, as reading the first token of an empty place is, so it is
 * caught here and the next state draws again. The error boundary around the
 * picture keeps a failure until the code changes.
 */
const drawFrame = (
  ...frame: Parameters<typeof renderVisualizerHir>
): ReactNode => {
  try {
    return renderVisualizerHir(...frame);
  } catch (error) {
    return (
      <PictureProblem
        message={error instanceof Error ? error.message : String(error)}
      />
    );
  }
};

/**
 * The picture itself: the visualizer lowered by the language worker and
 * interpreted here for the state on screen. No code from the net runs; a
 * visualizer that does not lower shows its first diagnostic instead.
 */
const NetVisualizerPicture: React.FC<
  Omit<NetStateVisualizationProps, "plugin">
> = ({ net, path, code, size }) => {
  const extensions = useSDCPNState((document) => document.extensions);
  const hir = useVisualizerHir(
    code,
    buildNetVisualizerContext(net, extensions),
  );
  // The frame being shown: the current one of a run, or none before one.
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  const state = useNetStateReader(
    net,
    path,
  )(totalFrames > 0 ? currentFrameReader : null);

  if (!hir.ok) {
    return (
      <PictureProblem
        message={
          hir.diagnostics[0]?.message ?? "This visualizer cannot be drawn."
        }
      />
    );
  }
  if (!state.ok) {
    return <PictureProblem message={state.message} />;
  }
  const { places, parameters } = state.state;
  return drawFrame(hir.view, { places }, parameters, size);
};

/**
 * Renders one of a net's visualizers from simulation frame data, falling
 * back to the initial marking when no simulation has run. A visualizer that
 * names a plugin is drawn by that plugin, which is given empty code as any
 * other. The editor itself draws nothing for empty code.
 *
 * The code, the net and the path are deferred together. An edit to any of
 * them can need the code read again, and until that is done the picture
 * stays the one of before the edit, all of it.
 */
export const NetStateVisualization: React.FC<NetStateVisualizationProps> = ({
  net: latestNet,
  code: latestCode,
  plugin,
  path: latestPath,
  size,
}) => {
  const net = useDeferredValue(latestNet);
  const path = useDeferredValue(latestPath);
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
