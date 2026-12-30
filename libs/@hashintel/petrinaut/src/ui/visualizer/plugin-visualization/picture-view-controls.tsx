import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { pictureTone } from "./picture-tone";

import type { VisualizerViewControls } from "../../plugins/plugin-visualizer";

/** A stack in the corner that progress and notices leave free, as the canvas has its own. */
const cornerStyle = css({
  position: "absolute",
  right: "[8px]",
  bottom: "[8px]",
  display: "flex",
  flexDirection: "column",
  // A picture too short for one column under its menu gets another beside it.
  flexWrap: "wrap-reverse",
  maxHeight: "[calc(100% - 50px)]",
  gap: "[2px]",
  // Button's own colours are for a light page. These show on either tone.
  "& button": {
    color: "[inherit]",
    background: "[var(--picture-control-backing)]",
    borderColor: "[var(--picture-control-border)]",
    backdropFilter: "[blur(10px)]",
  },
  "& button:not([aria-disabled=true]):hover": {
    background:
      "[linear-gradient(rgba(128, 128, 128, 0.2), rgba(128, 128, 128, 0.2)), var(--picture-control-backing)]",
  },
  // Named with its hover too, which would otherwise win and look not pressed.
  "& button[aria-pressed='true'], & button[aria-pressed='true']:not([aria-disabled=true]):hover":
    {
      background:
        "[linear-gradient(rgba(128, 128, 128, 0.55), rgba(128, 128, 128, 0.55)), var(--picture-control-backing)]",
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
      size="sm"
      variant="subtle"
      iconName="hand"
      aria-label="Drag to move"
      aria-pressed={dragMoves}
      tooltip="Drag to move"
      tooltipOptions={{ position: "left" }}
      onClick={() => setDragMoves(!dragMoves)}
    />
    <Button
      size="sm"
      variant="subtle"
      iconName="plus"
      aria-label="Zoom in"
      tooltip="Zoom in"
      tooltipOptions={{ position: "left" }}
      onClick={zoomIn}
    />
    <Button
      size="sm"
      variant="subtle"
      iconName="dash"
      aria-label="Zoom out"
      tooltip="Zoom out"
      tooltipOptions={{ position: "left" }}
      onClick={zoomOut}
    />
    <Button
      size="sm"
      variant="subtle"
      iconName="collapse"
      aria-label="Reset view"
      tooltip="Reset view"
      tooltipOptions={{ position: "left" }}
      // `disabled` would drop the focus of a person who resets with the keyboard.
      aria-disabled={reset === null}
      className={idleStyle}
      onClick={() => reset?.()}
    />
  </div>
);
