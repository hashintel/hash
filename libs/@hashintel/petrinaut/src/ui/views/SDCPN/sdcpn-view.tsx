/**
 * @layerRoot ui.views.canvas
 * @role Renders the net as an interactive graph, with node and arc interaction
 */

import { use, useRef, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import { SDCPNContext } from "../../../react/document/sdcpn-context";
import { CanvasFrameStoreProvider } from "./canvas-frame-store";
import { CanvasPointerContext, createCanvasPointer } from "./canvas-pointer";
import { CursorTooltip } from "./components/cursor-tooltip";
import { useAutomaticLayout } from "./hooks/use-automatic-layout";
import { useLayoutGlide } from "./hooks/use-layout-glide";
import { useContainerSize } from "./hooks/util/use-container-size";
import { ReactFlowCanvas } from "./renderers/react-flow/react-flow-canvas";
import { useCanvasScene } from "./use-canvas-scene";

import type { CanvasController } from "./canvas-renderer";

const containerSizeSettleMs = 100;

const canvasContainerStyle = css({
  width: "[100%]",
  height: "[100%]",
  position: "relative",
});

/**
 * The largest net whose nodes glide to a new arrangement. A glide draws every
 * node and arc again on each frame, and on a larger net the frames come too
 * slowly to read as motion: its nodes go to their places in one step.
 */
const maxGlidingNodes = 80;

const ignoreControllerChange = (_controller: CanvasController | null) => {};

/**
 * SDCPNView builds the renderer-agnostic scene for the active net and hands
 * it to the canvas renderer. It measures the canvas container and only
 * mounts the renderer once the size is known, so the net renders centered
 * from its very first frame. Switching to another net remounts the frame
 * store and the renderer under it, so the store holds only the new net's
 * transitions and the renderer centers on the new net.
 *
 * While the user has the canvas draw the automatic layout, a net is first
 * drawn once its layout is known: the renderer opens on the viewport saved
 * for that layout, and no node is seen where the net holds it. A layout
 * turned on, turned off or changed under a net already drawn arrives in the
 * scene at once, and the nodes glide to it: the scene says where they will
 * be, and the renderer is told how far each still is from there.
 */
export const SDCPNView: React.FC<{
  onControllerChange?: (controller: CanvasController | null) => void;
}> = ({ onControllerChange = ignoreControllerChange }) => {
  const canvasContainer = useRef<HTMLDivElement>(null);
  const containerSize = useContainerSize(
    canvasContainer,
    containerSizeSettleMs,
  );
  const { petriNetId } = use(SDCPNContext);
  const { activeNet, activeComponentId } = use(ActiveNetContext);
  const [pointer] = useState(createCanvasPointer);
  const netKey = `${petriNetId}/${activeComponentId ?? ""}`;
  const layout = useAutomaticLayout(activeNet, netKey);
  const scene = useCanvasScene(canvasContainer, pointer, layout.positions);

  const [drawnNetKey, setDrawnNetKey] = useState<string | null>(null);
  const readyToDraw = containerSize !== null && !layout.pending;
  const drawn = drawnNetKey === netKey;
  if (readyToDraw && !drawn) {
    setDrawnNetKey(netKey);
  }
  const nodeOffsets = useLayoutGlide({
    net: activeNet,
    netKey,
    layout: layout.positions,
    drawn,
    maxNodes: maxGlidingNodes,
  });

  return (
    <div ref={canvasContainer} className={canvasContainerStyle}>
      {containerSize && (readyToDraw || drawn) && (
        <CanvasPointerContext value={pointer}>
          <CanvasFrameStoreProvider key={petriNetId}>
            <ReactFlowCanvas
              scene={scene}
              nodeOffsets={nodeOffsets}
              containerSize={containerSize}
              registerController={onControllerChange}
            />
          </CanvasFrameStoreProvider>
        </CanvasPointerContext>
      )}
      <CursorTooltip />
    </div>
  );
};
