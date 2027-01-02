/**
 * The contract between the canvas view and a renderer. A renderer draws a
 * {@link CanvasScene}, owns the viewport, and publishes a
 * {@link CanvasController} for the shared overlays and hooks around it.
 * Interaction semantics live in the shared `useCanvasInteractions`, so a
 * renderer only turns its own hit testing and gestures into those calls.
 */

import { requiredContext } from "../../shared/required-context";

import type { CanvasViewport } from "../../../react/state/canvas-viewport-context";
import type {
  CanvasNodeOffsets,
  CanvasPoint,
  CanvasScene,
} from "./canvas-scene";
import type { Size } from "@hashintel/petrinaut-core";

/** The viewport type is owned by the React layer, where it is persisted. */
export type { CanvasViewport };

export type FrameSceneResult = "framed" | "empty" | "no-renderer" | "timed-out";

export type CanvasController = {
  /**
   * Where the viewport will come to rest: the target of an eased move under
   * way, or where it is now.
   */
  getRestViewport: () => CanvasViewport;
  /** `animate` eases the move when the renderer supports it. */
  setViewport: (
    viewport: CanvasViewport,
    options?: { animate?: boolean },
  ) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  /** Frames the whole scene, easing the move when the renderer supports it. */
  fitView: () => Promise<FrameSceneResult>;
  /**
   * Frames once after the renderer has committed its next scene. The promise
   * is bounded so callers never wait indefinitely for an unmounted renderer.
   */
  frameSceneAfterRender: () => Promise<FrameSceneResult>;
  /** Client (viewport-relative screen) coordinates to scene coordinates. */
  screenToScene: (point: CanvasPoint) => CanvasPoint;
};

/** The controller of the renderer this component is rendered inside. */
export const [CanvasControllerContext, useCanvasController] =
  requiredContext<CanvasController>("CanvasRenderer");

type CanvasRendererProps = {
  scene: CanvasScene;
  /**
   * How far from its place in the scene each node is drawn while the nodes
   * move to a new arrangement, or null while they are at rest. The camera
   * answers to the scene: where the nodes will be.
   */
  nodeOffsets: CanvasNodeOffsets | null;
  /** Settled size of the canvas container. */
  containerSize: Size;
  /** Publishes this renderer's controller to the editor-level command seam. */
  registerController: (controller: CanvasController | null) => void;
};

export type CanvasRenderer = React.FC<CanvasRendererProps>;
