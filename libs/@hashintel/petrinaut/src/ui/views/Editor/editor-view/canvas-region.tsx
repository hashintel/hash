import { Activity, type ReactNode } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { entityLabel } from "@hashintel/petrinaut-core";

import { useEditorActions } from "../../../../react/state/editor-context";
import { useOpenVisualizer } from "../../../../react/state/use-open-net-visualizers";
import { styleRef } from "../../../shared/readings";
import {
  BOTTOM_BAR_GAP,
  BOTTOM_BAR_HEIGHT,
} from "../../../shared/ui-constants";
import { useCanvasInsetsReader } from "../../../shared/use-canvas-insets";
import { SDCPNView } from "../../SDCPN/sdcpn-view";
import { OpenNetPicture } from "./canvas-region/open-net-picture";

import type { CanvasController } from "../../SDCPN/canvas-renderer";
import type { NetVisualizer } from "@hashintel/petrinaut-core";

/** The room the view keeps between its content and what borders it. */
const viewMargin = 12;

const viewStyle = css({
  position: "absolute",
  inset: "[0]",
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  gap: "[8px]",
  minWidth: "[0]",
  minHeight: "[0]",
  userSelect: "text",
});

// As tall as the view selector it sits beside.
const headerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[12px]",
  flexShrink: "0",
  height: "[24px]",
});

const titleStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  textStyle: "sm",
  fontWeight: "semibold",
  color: "neutral.s115",
});

const pictureStyle = css({
  flex: "[1]",
  minHeight: "[0]",
});

/**
 * The picture of an open visualizer, in the room the docked panels and the
 * bottom bar leave of the canvas. The panels lie over the canvas, so the view
 * follows their sizes to stay clear of them.
 */
const VisualizerView: React.FC<{
  visualizer: NetVisualizer;
  headerStart: ReactNode;
}> = ({ visualizer, headerStart }) => {
  const readInsets = useCanvasInsetsReader();
  const { clearSelection } = useEditorActions();

  return (
    <div
      className={viewStyle}
      ref={styleRef({
        paddingTop: () => viewMargin,
        paddingLeft: () => readInsets().left + viewMargin,
        paddingRight: () => readInsets().right + viewMargin,
        paddingBottom: () =>
          readInsets().bottom + BOTTOM_BAR_GAP + BOTTOM_BAR_HEIGHT + viewMargin,
      })}
    >
      <div className={headerStyle}>
        {headerStart}
        <span className={titleStyle}>{entityLabel(visualizer)}</span>
        <Button
          size="xs"
          variant="subtle"
          tone="neutral"
          iconName="close"
          tooltip="Close the visualizer and show the net"
          onClick={clearSelection}
        >
          Back to the net
        </Button>
      </div>
      <div className={pictureStyle}>
        <OpenNetPicture visualizer={visualizer} />
      </div>
    </div>
  );
};

/**
 * What the middle of the editor shows: the canvas, or the picture of the
 * visualizer that is open in its place.
 *
 * The canvas stays mounted, hidden, under an open visualizer: it keeps its
 * viewport, and is there at once when the visualizer closes.
 */
export const CanvasRegion: React.FC<{
  onControllerChange: (controller: CanvasController | null) => void;
  /** What the visualizer's header leaves room for at its start: the view selector, where there is one. */
  visualizerHeaderStart?: ReactNode;
}> = ({ onControllerChange, visualizerHeaderStart = null }) => {
  const openVisualizer = useOpenVisualizer();

  return (
    <>
      <Activity mode={openVisualizer ? "hidden" : "visible"}>
        <SDCPNView onControllerChange={onControllerChange} />
      </Activity>
      {openVisualizer ? (
        <VisualizerView
          visualizer={openVisualizer}
          headerStart={visualizerHeaderStart}
        />
      ) : null}
    </>
  );
};
