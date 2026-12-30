import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { pictureTone } from "./picture-tone";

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
  // Button's own colours are for a light page. These show on either tone.
  "& button": { color: "[inherit]" },
  "& button:not([aria-disabled=true]):hover": {
    background: "[rgba(128, 128, 128, 0.2)]",
    borderColor: "[transparent]",
  },
  // Named with its hover too, which would otherwise win and look not pressed.
  "& button[aria-pressed='true'], & button[aria-pressed='true']:not([aria-disabled=true]):hover":
    {
      background: "[rgba(128, 128, 128, 0.55)]",
      borderColor: "[transparent]",
    },
  "& button:focus-visible": { outlineColor: "[currentColor]" },
  opacity: "[0]",
  transition: "[opacity 140ms ease-out]",
  "[data-plugin-visualizer]:hover &": { opacity: "[1]" },
  _focusWithin: { opacity: "[1]" },
  "@media (hover: none)": { opacity: "[1]" },
  "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
});

const idleStyle = css({
  "&[aria-disabled='true']": { opacity: "[0.4]", cursor: "default" },
});

/** Buttons that move the view of a picture, shown while the pointer is over it. */
export const PictureViewControls: React.FC<{
  controls: VisualizerViewControls;
}> = ({
  controls: { dragMoves, setDragMoves, zoomIn, zoomOut, reset, dark },
}) => (
  <div
    className={cx(cornerStyle, pictureTone({ dark }))}
    data-picture-view-controls
  >
    <Button
      size="xs"
      variant="ghost"
      iconName="hand"
      aria-label="Drag to move"
      aria-pressed={dragMoves}
      tooltip="Drag to move"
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
