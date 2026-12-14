import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ComponentProps, Ref } from "react";

const controlsStyle = css({
  position: "absolute",
  bottom: "[8px]",
  left: "[8px]",
  display: "flex",
  gap: "[2px]",
  zIndex: "[1]",
  padding: "[2px]",
  borderRadius: "[8px]",
  backgroundColor: "[rgba(255, 255, 255, 0.58)]",
  color: "neutral.s100",
  "& svg": { filter: "[drop-shadow(0 1px 0 rgba(255, 255, 255, 0.35))]" },
  pointerEvents: "none",
  backdropFilter: "[blur(10px) saturate(140%)]",
  opacity: "[0]",
  transition: "[opacity 140ms ease-out]",
  "[data-visualizer-scene]:hover &": { opacity: "[1]", pointerEvents: "auto" },
  _focusWithin: { opacity: "[1]", pointerEvents: "auto" },
  "@media (hover: none)": { opacity: "[1]", pointerEvents: "auto" },
  "[data-animated='false'] &": { transition: "[none]" },
  "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
});

const pressedStyle = css({
  "&[aria-pressed='true']": {
    color: "blue.s80",
    backgroundColor: "blue.s20",
  },
});

/**
 * The controls a picture shows while it is hovered: the switch that hands
 * the pointer and the keys to the picture, and a way back to the view the
 * code declares once the viewer has left it.
 */
export const ViewportControls = ({
  exploreRef,
  exploreLabel,
  exploreIcon,
  exploring,
  onExploreToggle,
  changed,
  onReset,
}: {
  exploreRef: Ref<HTMLButtonElement>;
  exploreLabel: string;
  exploreIcon: ComponentProps<typeof Button>["iconName"];
  exploring: boolean;
  onExploreToggle: () => void;
  changed: boolean;
  onReset: () => void;
}) => (
  <div className={controlsStyle} data-visualizer-control>
    <Button
      ref={exploreRef}
      size="xs"
      variant="ghost"
      iconName={exploreIcon}
      aria-label={exploreLabel}
      aria-pressed={exploring}
      tooltip={exploreLabel}
      className={pressedStyle}
      onClick={onExploreToggle}
    />
    {changed ? (
      <Button
        size="xs"
        variant="ghost"
        iconName="collapse"
        aria-label="Reset view"
        aria-keyshortcuts="0"
        tooltip="Reset view"
        onClick={onReset}
      />
    ) : null}
  </div>
);
