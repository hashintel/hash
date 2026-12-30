import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { VisualizerViewControls } from "../../plugins/plugin-visualizer";

/** The corner that progress and notices leave free. */
const cornerStyle = css({
  position: "absolute",
  right: "[8px]",
  bottom: "[8px]",
  display: "flex",
  gap: "[2px]",
  padding: "[2px]",
  borderRadius: "[8px]",
  backgroundColor: "[rgba(255, 255, 255, 0.82)]",
  color: "neutral.s100",
  opacity: "[0]",
  transition: "[opacity 140ms ease-out]",
  "[data-plugin-visualizer]:hover &": { opacity: "[1]" },
  _focusWithin: { opacity: "[1]" },
  "@media (hover: none)": { opacity: "[1]" },
  "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
});

const pressedStyle = css({
  "&[aria-pressed='true']": {
    color: "blue.s80",
    backgroundColor: "blue.s20",
  },
});

const idleStyle = css({
  "&[aria-disabled='true']": { opacity: "[0.4]", cursor: "default" },
});

/** Buttons that move the view of a picture, shown while the pointer is over it. */
export const PictureViewControls: React.FC<{
  controls: VisualizerViewControls;
}> = ({ controls: { dragMoves, setDragMoves, zoomIn, zoomOut, reset } }) => (
  <div className={cornerStyle} data-picture-view-controls>
    <Button
      size="xs"
      variant="ghost"
      iconName="hand"
      aria-label="Drag to move"
      aria-pressed={dragMoves}
      tooltip="Drag to move"
      className={pressedStyle}
      onClick={() => setDragMoves(!dragMoves)}
    />
    <Button
      size="xs"
      variant="ghost"
      iconName="zoomOut"
      aria-label="Zoom out"
      tooltip="Zoom out"
      onClick={zoomOut}
    />
    <Button
      size="xs"
      variant="ghost"
      iconName="zoomIn"
      aria-label="Zoom in"
      tooltip="Zoom in"
      onClick={zoomIn}
    />
    <Button
      size="xs"
      variant="ghost"
      iconName="collapse"
      aria-label="Reset view"
      tooltip="Reset view"
      // `disabled` would drop the focus of a person who resets with the keyboard.
      aria-disabled={reset === null}
      className={idleStyle}
      onClick={() => reset?.()}
    />
  </div>
);
