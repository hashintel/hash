import {
  NodeToolbar,
  Position,
  useInternalNode,
  useViewport,
} from "@xyflow/react";
import { lazy, Suspense, use, useEffect, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { getDocumentUri, inlineEnumsOf } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { useStoreSelector } from "../../../../../../react/shared/use-store";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../react/state/editor-context";
import { useUserSettings } from "../../../../../../react/state/user-settings-context";
import { useCodeNavigation } from "../../../../../monaco/code-navigation-context";
import { usePetrinautPresentation } from "../../../../../presentation/presentation-context";
import { VisualizerLoading } from "../../../../../visualizer/visualizer-loading";
import { CanvasPointerContext, useIsHovered } from "../../../canvas-pointer";
import { VisualizerWindow } from "./place-state-tooltip/visualizer-window";

import type { PointerEvent } from "react";

const PlaceStateVisualization = lazy(() =>
  import("../../../../../visualizer/place-state-visualization").then(
    (module) => ({
      default: module.PlaceStateVisualization,
    }),
  ),
);

const triggerStyle = css({
  display: "flex",
  width: "[22px]",
  height: "[22px]",
  borderRadius: "full",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  boxShadow: "[0 1px 4px rgba(0, 0, 0, 0.18)]",
  "&[data-animated='true']": {
    transition: "[opacity 100ms ease-out, transform 120ms ease-out]",
    "@starting-style": { opacity: "[0]", transform: "[scale(0.75)]" },
    _hover: { transform: "[scale(1.1)]" },
    "@media (prefers-reduced-motion: reduce)": {
      transition: "[none]",
      transform: "none",
    },
  },
  _hover: {
    backgroundColor: "neutral.s30",
    boxShadow: "[0 2px 6px rgba(0, 0, 0, 0.22)]",
  },
  "&:has(:focus-visible)": {
    outline: "[2px solid {colors.blue.s80}]",
    outlineOffset: "[2px]",
  },
});

export const PlaceStateTooltip = ({ nodeId }: { nodeId: string }) => {
  const presentation = usePetrinautPresentation();
  const { activeNet } = use(ActiveNetContext);
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
  // Each answer for this place alone: a place renders when its own changes.
  const keptOpen = useEditorState((editor) =>
    editor.keptOpenVisualizerPlaceIds.has(nodeId),
  );
  const opened = useEditorState(
    (editor) => editor.openVisualizerPlaceId === nodeId,
  );
  const editing = useEditorState(
    (editor) => editor.focusedVisualizerPlaceId === nodeId,
  );
  const anotherEditing = useEditorState(
    (editor) =>
      editor.focusedVisualizerPlaceId !== null &&
      editor.focusedVisualizerPlaceId !== nodeId,
  );
  const stackIndex = useEditorState(
    (editor) => editor.visualizerStack.indexOf(nodeId) + 1,
  );
  const {
    bringVisualizerToFront,
    keepPlaceVisualizerOpen,
    closePlaceVisualizer,
    openPlaceVisualizer,
  } = useEditorActions();
  const { hoveredId, hoverOnReleaseId } = use(CanvasPointerContext);
  const hovered = useIsHovered(nodeId);
  // While the preview is open, what the pointer is on: each node or line it
  // crosses on its way to the preview starts the grace period again.
  const hoveredWhileOpen = useStoreSelector(hoveredId, (id) =>
    opened ? id : null,
  );
  const codeNavigation = useCodeNavigation();
  const node = useInternalNode(nodeId);
  const viewport = useViewport();
  const [eyeHovered, setEyeHovered] = useState(false);
  const [eyeFocused, setEyeFocused] = useState(false);
  const openingEditor =
    codeNavigation.focusRequest?.path ===
    getDocumentUri("place-visualizer", nodeId);

  useEffect(() => {
    if ((!eyeHovered && !eyeFocused) || keptOpen) return;
    const timeout = setTimeout(() => openPlaceVisualizer(nodeId), 15);
    return () => clearTimeout(timeout);
  }, [eyeHovered, eyeFocused, keptOpen, nodeId, openPlaceVisualizer]);

  useEffect(() => {
    if (
      !opened ||
      keptOpen ||
      eyeFocused ||
      editing ||
      openingEditor ||
      hoveredWhileOpen === nodeId
    )
      return;
    // Give the pointer time to cross the gap between the place and its preview.
    const timeout = setTimeout(() => openPlaceVisualizer(null), 200);
    return () => clearTimeout(timeout);
  }, [
    opened,
    keptOpen,
    eyeFocused,
    editing,
    openingEditor,
    hoveredWhileOpen,
    nodeId,
    openPlaceVisualizer,
  ]);

  const place = activeNet.places.find((candidate) => candidate.id === nodeId);
  const placeType = inlineEnumsOf(activeNet.types, activeNet.enums).find(
    (type) => type.id === place?.colorId,
  );
  if (
    !presentation.showCustomVisualizers ||
    !place ||
    place.visualizerCode === undefined ||
    !node
  )
    return null;

  const keepHovered = {
    onPointerEnter: (event: PointerEvent) => {
      // A window kept open stays through a pan, which carries it under the
      // pressed pointer as it does a node: its place is hovered at the
      // release. A preview would close under a pointer that does not hover
      // its place, and the place of an eye is lit already, so both hover it
      // whatever the buttons.
      const waitsForRelease = keptOpen && event.buttons !== 0;
      (waitsForRelease ? hoverOnReleaseId : hoveredId).set(nodeId);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (
        event.relatedTarget instanceof Element &&
        event.relatedTarget.closest(".react-flow__node")
      )
        return;
      hoveredId.set(null);
      hoverOnReleaseId.set(null);
    },
  };

  // The window closes under the pointer, which then never leaves it.
  const close = () => {
    setEyeHovered(false);
    setEyeFocused(false);
    closePlaceVisualizer(nodeId);
    if (hoveredId.get() === nodeId) {
      hoveredId.set(null);
    }
    if (hoverOnReleaseId.get() === nodeId) {
      hoverOnReleaseId.set(null);
    }
  };

  const showTrigger =
    !keptOpen &&
    !!place.visualizerCode &&
    (hovered || node.selected) &&
    !node.dragging;
  const below =
    node.internals.positionAbsolute.y * viewport.zoom + viewport.y < 94;

  return (
    <>
      {(keptOpen || opened || editing) && (
        <VisualizerWindow
          nodeId={nodeId}
          name={place.name}
          editing={editing}
          muted={anotherEditing}
          animated={showAnimations}
          stackIndex={stackIndex}
          onActivate={() => bringVisualizerToFront(nodeId)}
          onKeepOpen={() => {
            setEyeFocused(false);
            setEyeHovered(false);
            keepPlaceVisualizerOpen(nodeId);
          }}
          onClose={close}
          onEdit={
            codeNavigation.enabled
              ? () =>
                  codeNavigation.open(
                    getDocumentUri("place-visualizer", nodeId),
                    { maximize: true },
                  )
              : undefined
          }
          {...keepHovered}
          onPointerEnter={(event) => {
            keepHovered.onPointerEnter(event);
            openPlaceVisualizer(nodeId);
          }}
        >
          {(size) => (
            <Suspense fallback={<VisualizerLoading />}>
              <PlaceStateVisualization
                size={size}
                place={place}
                placeType={placeType ?? null}
              />
            </Suspense>
          )}
        </VisualizerWindow>
      )}
      {showTrigger && (
        <NodeToolbar
          nodeId={nodeId}
          isVisible
          position={below ? Position.Bottom : Position.Top}
          offset={-11}
        >
          <div
            // nokey: a press here draws no selection box, as on the window.
            className={cx(triggerStyle, "nokey")}
            title="Click to keep open"
            data-animated={showAnimations}
            {...keepHovered}
            onPointerEnter={(event) => {
              keepHovered.onPointerEnter(event);
              setEyeHovered(true);
            }}
            onPointerLeave={(event) => {
              setEyeHovered(false);
              keepHovered.onPointerLeave(event);
            }}
          >
            <Button
              className={css({
                width: "[20px]",
                minWidth: "[20px]",
                height: "[20px]",
                padding: "[0]",
              })}
              size="xs"
              variant="ghost"
              shape="round"
              iconName="eye"
              aria-label="Show state visualizer"
              onFocus={() => setEyeFocused(true)}
              onBlur={() => setEyeFocused(false)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                }
              }}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setEyeHovered(false);
                setEyeFocused(false);
                keepPlaceVisualizerOpen(nodeId);
                openPlaceVisualizer(nodeId);
              }}
            />
          </div>
        </NodeToolbar>
      )}
    </>
  );
};
