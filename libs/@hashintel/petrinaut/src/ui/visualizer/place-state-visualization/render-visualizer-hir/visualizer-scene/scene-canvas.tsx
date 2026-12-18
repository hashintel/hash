/* eslint-disable jsx-a11y/no-noninteractive-element-interactions -- The canvas switches from an image to a keyboard-accessible application while exploring. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useUserSettings } from "../../../../../react/state/user-settings-context";
import { ViewportControls } from "../viewport-controls";
import { viewportStyle } from "../viewport-style";
import { frameCauseOf, useFramePlayback } from "./frame-playback";
import { modelNotices, modelStore } from "./model-store";
import { homeOrbit, isHomeOrbit, turnOrbit, zoomOrbit } from "./orbit";
import {
  advanceSceneMotion,
  isSceneMoving,
  sceneInMotion,
} from "./scene-motion";
import { drawScene } from "./scene-renderer";

import type { FramePlayback } from "./frame-playback";
import type { SceneMotion } from "./scene-motion";
import type { SceneFrame } from "./scene-renderer";
import type { SceneModels, VisualizerScene } from "@hashintel/petrinaut-core";
import type { PointerEvent } from "react";

const canvasStyle = css({
  display: "block",
  width: "[100%]",
  height: "[100%]",
});

const noticesStyle = css({
  position: "absolute",
  top: "[8px]",
  left: "[8px]",
  right: "[8px]",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "[4px]",
  zIndex: "[1]",
});

const failureStyle = css({
  padding: "[4px 8px]",
  borderRadius: "[6px]",
  backgroundColor: "[rgba(255, 255, 255, 0.82)]",
  color: "[#b91c1c]",
  textStyle: "xs",
});

/** Radians turned per pixel dragged. */
const turnPerPixel = 0.008;
const turnPerKey = Math.PI / 24;

/** Whether `next` is made of the very parts `drawn` was drawn from. */
const sameFrame = (drawn: SceneFrame | null, next: SceneFrame): boolean =>
  drawn !== null &&
  drawn.scene === next.scene &&
  drawn.models === next.models &&
  drawn.modelStates === next.modelStates &&
  drawn.orbit === next.orbit &&
  drawn.size === next.size &&
  drawn.pixelRatio === next.pixelRatio;

export type SceneCanvasProps = {
  scene: VisualizerScene;
  /** The file of each model the scene's code declares. */
  models: SceneModels;
  size: { width: number; height: number };
};

/**
 * One 3D picture: a canvas the renderer draws each frame into, the orbit
 * the viewer has turned it by, and what there is to say about its models.
 *
 * The canvas is the renderer's, an external system, so it is drawn from an
 * effect: once for every scene, orbit, size or model that changes, and then
 * on each animation frame for as long as a shape of the scene is under way.
 * The movement is `scene-motion.ts`'s. All that is kept here is what it
 * returned for the last frame, and the playback that frame was shown under.
 */
export const SceneCanvas = ({ scene, models, size }: SceneCanvasProps) => {
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
  const modelStates = useSyncExternalStore(
    modelStore.subscribe,
    modelStore.getSnapshot,
  );
  const [orbit, setOrbit] = useState(homeOrbit);
  const [exploring, setExploring] = useState(false);
  const [dragging, setDragging] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exploreRef = useRef<HTMLButtonElement>(null);
  const dragged = useRef<{ id: number; x: number; y: number } | null>(null);
  const shown = useRef<{ motion: SceneMotion; playback: FramePlayback } | null>(
    null,
  );
  /** What the canvas shows. */
  const drawn = useRef<SceneFrame | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const { seeks, firing, speed, stopped } = useFramePlayback();
  const navigable = scene.options.navigation === "orbit";
  const notices = modelNotices(models, modelStates);

  // A draw between two frames fails outside of React: it is thrown here, for
  // the boundary that a draw from the effect reaches by itself.
  if (failure) {
    throw failure;
  }

  useEffect(() => {
    for (const url of models.values()) {
      modelStore.request(url);
    }
  }, [models]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    // One clock for a frame's arrival and for every draw after it.
    const arrivedAt = performance.now();
    const playback = { seeks, firing, speed, stopped };
    const animated =
      showAnimations &&
      !(
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    const motion = advanceSceneMotion(shown.current?.motion ?? null, scene, {
      at: arrivedAt,
      cause: frameCauseOf(shown.current?.playback ?? null, playback, animated),
      speed,
    });
    shown.current = { motion, playback };

    let nextDraw: number | null = null;
    const draw = (now: number) => {
      const frame: SceneFrame = {
        scene: sceneInMotion(motion, now),
        models,
        modelStates,
        orbit,
        size,
        pixelRatio: window.devicePixelRatio,
      };
      // The playback changes without the picture: each move of a drag
      // between two firings puts the view where it is. A scene at rest is
      // its frame itself, so what the canvas shows is told by identity.
      if (!sameFrame(drawn.current, frame)) {
        drawScene(canvas, frame);
        drawn.current = frame;
      }
      nextDraw = isSceneMoving(motion, now)
        ? requestAnimationFrame(() => {
            try {
              draw(performance.now());
            } catch (error) {
              setFailure(
                error instanceof Error ? error : new Error(String(error)),
              );
            }
          })
        : null;
    };
    draw(arrivedAt);
    return () => {
      if (nextDraw !== null) {
        cancelAnimationFrame(nextDraw);
      }
    };
  }, [
    scene,
    models,
    modelStates,
    orbit,
    size,
    seeks,
    firing,
    speed,
    stopped,
    showAnimations,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !exploring) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      setOrbit((previous) =>
        zoomOrbit(
          previous,
          Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.005),
        ),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [exploring]);

  const endDrag = (event: PointerEvent<HTMLCanvasElement>) => {
    if (dragged.current?.id !== event.pointerId) return;
    dragged.current = null;
    event.stopPropagation();
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      className={viewportStyle}
      data-visualizer-scene
      data-animated={showAnimations}
      role="group"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !exploring) return;
        event.preventDefault();
        event.stopPropagation();
        setExploring(false);
        exploreRef.current?.focus({ preventScroll: true });
      }}
    >
      <canvas
        ref={canvasRef}
        className={canvasStyle}
        style={{
          cursor: exploring ? (dragging ? "grabbing" : "grab") : undefined,
          touchAction: exploring ? "none" : undefined,
        }}
        role={exploring ? "application" : "img"}
        tabIndex={exploring ? 0 : -1}
        aria-label={exploring ? "Orbit 3D scene" : "3D scene"}
        onPointerDown={(event) => {
          if (!exploring || event.button !== 0 || dragged.current) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          dragged.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const previous = dragged.current;
          if (!exploring || previous?.id !== event.pointerId) return;
          event.stopPropagation();
          const yaw = (event.clientX - previous.x) * turnPerPixel;
          const pitch = (event.clientY - previous.y) * turnPerPixel;
          dragged.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
          setOrbit((current) => turnOrbit(current, yaw, pitch));
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={(event) => {
          if (!exploring) return;
          const turn = event.shiftKey ? turnPerKey * 4 : turnPerKey;
          const turns: Record<string, [yaw: number, pitch: number]> = {
            ArrowLeft: [-turn, 0],
            ArrowRight: [turn, 0],
            ArrowUp: [0, turn],
            ArrowDown: [0, -turn],
          };
          const turned = turns[event.key];
          if (turned)
            setOrbit((previous) => turnOrbit(previous, turned[0], turned[1]));
          else if (["+", "=", "-"].includes(event.key))
            setOrbit((previous) =>
              zoomOrbit(previous, event.key === "-" ? 1 / 1.2 : 1.2),
            );
          else if (event.key === "0") setOrbit(homeOrbit);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {notices.blockedHosts.length > 0 || notices.failures.length > 0 ? (
        <div className={noticesStyle} data-visualizer-control>
          {notices.blockedHosts.map((host) => (
            <Button
              key={host}
              size="xs"
              variant="subtle"
              iconName="cube"
              tooltip={`This scene draws models stored on ${host}. Loading them tells that host this document was opened.`}
              onClick={() => modelStore.allowHost(host)}
            >
              Load models from {host}
            </Button>
          ))}
          {notices.failures.map(({ name, message }) => (
            <div key={name} role="alert" className={failureStyle}>
              {`Model ${name} did not load. ${message}`}
            </div>
          ))}
        </div>
      ) : null}
      {navigable ? (
        <ViewportControls
          exploreRef={exploreRef}
          exploreLabel="Orbit"
          exploreIcon="rotate"
          exploring={exploring}
          onExploreToggle={() => {
            setExploring(!exploring);
            if (!exploring) canvasRef.current?.focus({ preventScroll: true });
          }}
          changed={!isHomeOrbit(orbit)}
          onReset={() => {
            setOrbit(homeOrbit);
            (exploring ? canvasRef.current : exploreRef.current)?.focus({
              preventScroll: true,
            });
          }}
        />
      ) : null}
    </div>
  );
};
