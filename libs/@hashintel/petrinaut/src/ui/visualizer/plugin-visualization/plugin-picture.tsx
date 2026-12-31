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
import { VisualizerLoading } from "../visualizer-loading";
import { PictureChoice } from "./picture-choice";
import { PictureCode } from "./picture-code";
import {
  createPictureDriver,
  type PictureDriver,
  type PictureStatus,
} from "./picture-driver";
import { PictureNotice } from "./picture-notice";
import { PictureProgress } from "./picture-progress";
import { PictureTooltip } from "./picture-tooltip";
import { PictureViewControls } from "./picture-view-controls";

import type {
  PluginVisualizer,
  VisualizerChoice,
  VisualizerLightControls,
  VisualizerNotice,
  VisualizerProgress,
  VisualizerTooltip,
  VisualizerViewControls,
} from "../../plugins/plugin-visualizer";
import type { VisualizedNet } from "../net-state";
import type { VisualizerSize } from "../place-state-visualization/render-visualizer-hir";

const viewportStyle = css({
  position: "relative",
  width: "[100%]",
  height: "[100%]",
  overflow: "hidden",
});

const canvasHolderStyle = css({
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

const PictureStatusNotice: React.FC<{
  status: PictureStatus;
  pluginName: string;
}> = ({ status, pluginName }) => {
  switch (status.kind) {
    case "loading":
    case "ready":
      return null;
    case "state":
      return <PictureNotice>{status.message}</PictureNotice>;
    case "plugin":
      return (
        <PictureNotice>
          {`The ${pluginName} plugin could not draw this visualizer. ${
            status.error instanceof Error
              ? status.error.message
              : String(status.error)
          }`}
        </PictureNotice>
      );
  }
};

/**
 * How far the buttons reach from the right edge of a picture, in pixels, with
 * a gap beside them. It counts the columns that `PictureViewControls` wraps them into.
 */
const viewControlsReach = (pictureHeight: number, buttons: number): number => {
  const inColumn = Math.max(1, Math.floor((pictureHeight - 48) / 28));
  return 14 + Math.ceil(buttons / inColumn) * 28;
};

export interface PluginPictureProps {
  pluginId: string;
  pluginName: string;
  visualizer: PluginVisualizer;
  net: VisualizedNet;
  code: string;
  path: readonly string[] | null;
  size: VisualizerSize;
}

const ready: PictureStatus = { kind: "ready" };
const noNotices: readonly VisualizerNotice[] = [];

/**
 * One picture of a plugin: what holds its canvas, the driver that has it
 * draw, and what there is to say over it, by the editor or by the picture.
 *
 * `PictureCode`, under it, tells the driver what to draw: the code, and the
 * state in view. A code that does not read leaves the last one that did on
 * the canvas, under its first problem.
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
  const [status, setStatus] = useState<PictureStatus>(ready);
  const [notices, setNotices] = useState(noNotices);
  const [tooltip, setTooltip] = useState<VisualizerTooltip | null>(null);
  const [progress, setProgress] = useState<VisualizerProgress | null>(null);
  const [choice, setChoice] = useState<VisualizerChoice | null>(null);
  const [viewControls, setViewControls] =
    useState<VisualizerViewControls | null>(null);
  const [lightControls, setLightControls] =
    useState<VisualizerLightControls | null>(null);

  // A callback of another identity ends the picture and starts one, which
  // loses what the plugin kept in it. The compiler does not know that, so
  // the one input that calls for it is named.
  const attach = useCallback(
    (element: HTMLDivElement) => {
      const created = createPictureDriver({
        visualizer,
        element,
        onStatus: setStatus,
        // A picture with nothing to say may say so with every draw.
        onNotices: (next) =>
          setNotices((said) =>
            said.length === 0 && next.length === 0 ? said : next,
          ),
        // A picture that plays says it again with every draw.
        onTooltip: (next) =>
          setTooltip((shown) =>
            JSON.stringify(shown) === JSON.stringify(next) ? shown : next,
          ),
        onProgress: (next) =>
          setProgress((shown) =>
            JSON.stringify(shown) === JSON.stringify(next) ? shown : next,
          ),
        onChoice: setChoice,
        onViewControls: setViewControls,
        onLightControls: setLightControls,
      });
      setDriver(created);
      return () => {
        created.dispose();
        setDriver(null);
        setStatus(ready);
        setNotices(noNotices);
        setTooltip(null);
        setProgress(null);
        setChoice(null);
        setViewControls(null);
        setLightControls(null);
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
    if (status.kind === "plugin") {
      track(status.error);
    }
  }, [status]);

  return (
    <div className={viewportStyle} data-plugin-visualizer={pluginId}>
      <div
        ref={attach}
        className={canvasHolderStyle}
        // Not role="img": it would hide from a screen reader what the plugin's
        // canvas offers, such as an orbit with the keyboard.
        role="group"
        aria-label={`Visualizer drawn by the ${pluginName} plugin`}
      />
      {/* The loading screen covers the choice and the controls with the picture. */}
      {choice ? <PictureChoice choice={choice} /> : null}
      {viewControls || lightControls ? (
        <PictureViewControls controls={viewControls} light={lightControls} />
      ) : null}
      {progress ? (
        <PictureProgress
          progress={progress}
          // A view that has moved can show its axes in the same corner.
          bottom={viewControls?.reset ? 80 : 8}
          right={
            viewControls || lightControls
              ? viewControlsReach(
                  height,
                  (viewControls ? 4 : 0) + (lightControls ? 1 : 0),
                )
              : 8
          }
        />
      ) : null}
      <div className={overlayStyle}>
        {driver ? (
          <Suspense fallback={<VisualizerLoading />}>
            <PictureCode
              driver={driver}
              visualizer={visualizer}
              net={net}
              code={code}
              path={path}
            />
            {status.kind === "loading" ? <VisualizerLoading /> : null}
          </Suspense>
        ) : null}
        <PictureStatusNotice status={status} pluginName={pluginName} />
        {notices.map(({ message, action }) => (
          <PictureNotice key={message} action={action}>
            {message}
          </PictureNotice>
        ))}
      </div>
      {tooltip ? <PictureTooltip tooltip={tooltip} size={size} /> : null}
    </div>
  );
};
