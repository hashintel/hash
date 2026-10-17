import { use, useState } from "react";

import { Icon, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  formatPlaybackSpeed,
  PLAYBACK_SPEEDS,
  PlaybackContext,
  type PlaybackSpeed,
} from "../../../../../react/playback/context";
import { ToolbarButton } from "./toolbar-button";

import type { ComputePlayMode } from "@hashintel/petrinaut-core";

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

const isComputeMode = (mode: string): mode is ComputePlayMode =>
  mode !== "viewOnly";

export type PlaybackSpeedMenuProps = {
  allowedSpeeds?: readonly PlaybackSpeed[];
};

/**
 * The playback speed as a video player shows it: the current speed is the
 * button's label, and pressing it lists the speeds to pick from. At the
 * bottom, one toggle for the rarely changed play mode: compute new steps
 * while playing, or only play the steps already computed. Both are about how
 * playback shows frames.
 */
export const PlaybackSpeedMenu = ({
  allowedSpeeds = PLAYBACK_SPEEDS,
}: PlaybackSpeedMenuProps) => {
  const {
    playbackSpeed,
    setPlaybackSpeed,
    playMode,
    setPlayMode,
    isComputeAvailable,
    isViewOnlyAvailable,
  } = use(PlaybackContext);
  // Turning compute back on restores the compute mode that was in use;
  // remembered in the render that sees it, as derived state.
  const [lastComputeMode, setLastComputeMode] =
    useState<ComputePlayMode>("computeMax");
  if (isComputeMode(playMode) && playMode !== lastComputeMode) {
    setLastComputeMode(playMode);
  }
  const computing = isComputeMode(playMode);
  const canToggle = computing ? isViewOnlyAvailable : isComputeAvailable;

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
      items={[
        ...allowedSpeeds.map((speed) => ({
          id: String(speed),
          text: formatPlaybackSpeed(speed),
          selected: speed === playbackSpeed,
          selectedStyle: "tick" as const,
          onClick: () => setPlaybackSpeed(speed),
        })),
        {
          id: "play-mode",
          label: "While playing",
          items: [
            {
              id: "compute-while-playing",
              text: "Compute new steps",
              description: "Off plays only the steps already computed",
              selected: computing,
              selectedStyle: "checkbox" as const,
              keepOpenOnSelect: true,
              disabled: !canToggle,
              onClick: () =>
                setPlayMode(computing ? "viewOnly" : lastComputeMode),
            },
          ],
        },
      ]}
    />
  );
};
