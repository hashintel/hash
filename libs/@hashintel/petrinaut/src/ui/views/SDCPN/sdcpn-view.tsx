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
 * turned on or changed under a net already drawn arrives in the scene.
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
  if (readyToDraw && drawnNetKey !== netKey) {
    setDrawnNetKey(netKey);
  }

  return (
    <div ref={canvasContainer} className={canvasContainerStyle}>
      {containerSize && (readyToDraw || drawnNetKey === netKey) && (
        <CanvasPointerContext value={pointer}>
          <CanvasFrameStoreProvider key={petriNetId}>
            <ReactFlowCanvas
              scene={scene}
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
