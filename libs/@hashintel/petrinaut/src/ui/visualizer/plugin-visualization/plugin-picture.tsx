import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

import { ErrorTrackerContext } from "../../../react/host/error-tracker-context";
import { viewportStyle } from "../place-state-visualization/render-visualizer-hir/viewport-style";
import { VisualizerLoading } from "../visualizer-loading";
import {
  createPictureDriver,
  type PictureDriver,
  type PictureProblem,
} from "./picture-driver";
import { PictureNotice } from "./picture-notice";
import { PictureProgram } from "./picture-program";
import { PictureState } from "./picture-state";

import type {
  PluginVisualizer,
  VisualizerNotice,
} from "../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../net-state";
import type { VisualizerSize } from "../place-state-visualization/render-visualizer-hir";

const canvasStyle = css({
  display: "block",
  width: "[100%]",
  height: "[100%]",
});

/** What is said over the picture. It takes no pointer: the canvas under it is the plugin's. */
const overlayStyle = css({
  position: "absolute",
  inset: "[0]",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "[4px]",
  padding: "[8px]",
  pointerEvents: "none",
});

const describeProblem = (problem: PictureProblem, pluginName: string): string =>
  problem.kind === "state"
    ? problem.message
    : `The ${pluginName} plugin could not draw this visualizer. ${
        problem.error instanceof Error
          ? problem.error.message
          : String(problem.error)
      }`;

export interface PluginPictureProps {
  pluginId: string;
  pluginName: string;
  visualizer: PluginVisualizer;
  net: VisualizedNet;
  code: string;
  path: readonly string[] | null;
  size: VisualizerSize;
}

const noNotices: readonly VisualizerNotice[] = [];

/**
 * One picture of a plugin: the canvas it draws on, the driver that calls it,
 * and what there is to say over it, by the editor or by the picture.
 *
 * The parts under it tell the driver what to show. `PictureProgram` reads
 * the code and gives the program, `PictureState` gives the states. A code
 * that does not read leaves the last program that did on the canvas, under
 * its first problem.
 */
export const PluginPicture: React.FC<PluginPictureProps> = ({
  pluginId,
  pluginName,
  visualizer,
  net,
  code,
  path,
  size,
}) => {
  const errorTracker = use(ErrorTrackerContext);
  const [driver, setDriver] = useState<PictureDriver | null>(null);
  const [problem, setProblem] = useState<PictureProblem | null>(null);
  const [notices, setNotices] = useState(noNotices);

  // A callback of another identity ends the picture and starts one, which
  // loses what the plugin kept in it. The compiler does not know that, so
  // the one input that calls for it is named.
  const attach = useCallback(
    (canvas: HTMLCanvasElement) => {
      let attached = true;
      const notify = (next: readonly VisualizerNotice[]) => {
        // A picture that has ended says nothing, and one with nothing to
        // say may say so with every state.
        if (attached) {
          setNotices((said) =>
            said.length === 0 && next.length === 0 ? said : next,
          );
        }
      };
      const created = createPictureDriver(
        (surfaceSize) =>
          visualizer.mount({ canvas, size: surfaceSize, notify }),
        setProblem,
      );
      setDriver(created);
      return () => {
        attached = false;
        created.dispose();
        setDriver(null);
        setProblem(null);
        setNotices(noNotices);
      };
    },
    [visualizer],
  );

  const { width, height } = size;
  useEffect(() => {
    driver?.resize({ width, height, pixelRatio: window.devicePixelRatio });
  }, [driver, width, height]);

  const track = useEffectEvent((error: unknown) =>
    errorTracker.captureException(error, {
      source: "plugin",
      tags: { pluginId, place: "visualizer" },
    }),
  );
  useEffect(() => {
    if (problem?.kind === "plugin") {
      track(problem.error);
    }
  }, [problem]);

  return (
    <div className={viewportStyle} data-plugin-visualizer={pluginId}>
      <canvas
        ref={attach}
        className={canvasStyle}
        role="img"
        aria-label={`Visualizer drawn by the ${pluginName} plugin`}
      />
      {driver ? <PictureState driver={driver} net={net} path={path} /> : null}
      <div className={overlayStyle}>
        {driver ? (
          <Suspense fallback={<VisualizerLoading />}>
            <PictureProgram
              driver={driver}
              visualizer={visualizer}
              net={net}
              code={code}
            />
          </Suspense>
        ) : null}
        {problem ? (
          <PictureNotice>{describeProblem(problem, pluginName)}</PictureNotice>
        ) : null}
        {notices.map(({ message, action }) => (
          <PictureNotice key={message} action={action}>
            {message}
          </PictureNotice>
        ))}
      </div>
    </div>
  );
};
