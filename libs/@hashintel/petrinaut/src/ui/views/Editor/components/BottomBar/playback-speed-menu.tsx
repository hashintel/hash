import { use } from "react";

import { Icon, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  formatPlaybackSpeed,
  PLAYBACK_SPEEDS,
  PlaybackContext,
  type PlaybackSpeed,
} from "../../../../../react/playback/context";
import { ToolbarButton } from "./toolbar-button";

// The toolbar button is a fixed 32px square with icon-sized (20px) text; the
// speed is a word, so it takes its own width and label-sized text. Inline,
// because a plain class ties with the button's recipe and loses on sheet
// order.
const speedButtonInlineStyle = {
  width: "auto",
  minWidth: 32,
  paddingInline: 6,
  gap: 2,
  fontSize: 11,
  lineHeight: 1,
  letterSpacing: "-0.2px",
} as const;

const speedButtonStyle = css({
  fontWeight: "medium",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

const speedMenuStyle = css({
  minWidth: "[96px]",
});

export type PlaybackSpeedMenuProps = {
  allowedSpeeds?: readonly PlaybackSpeed[];
};

/**
 * The playback speed as a video player shows it: the current speed is the
 * button's label, and pressing it lists the speeds to pick from.
 */
export const PlaybackSpeedMenu = ({
  allowedSpeeds = PLAYBACK_SPEEDS,
}: PlaybackSpeedMenuProps) => {
  const { playbackSpeed, setPlaybackSpeed } = use(PlaybackContext);

  return (
    <Menu
      position="top"
      className={speedMenuStyle}
      trigger={
        <ToolbarButton
          tooltip="Playback speed"
          ariaLabel={`Playback speed ${formatPlaybackSpeed(playbackSpeed)}`}
          className={speedButtonStyle}
          style={speedButtonInlineStyle}
        >
          {formatPlaybackSpeed(playbackSpeed)}
          <Icon name="chevronDown" size="xs" />
        </ToolbarButton>
      }
      items={allowedSpeeds.map((speed) => ({
        id: String(speed),
        text: formatPlaybackSpeed(speed),
        selected: speed === playbackSpeed,
        selectedStyle: "tick" as const,
        onClick: () => setPlaybackSpeed(speed),
      }))}
    />
  );
};
