import { use, useState } from "react";

import { Icon, Menu, NumberInput, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  formatPlaybackSpeed,
  PLAYBACK_SPEEDS,
  PlaybackContext,
  type PlaybackSpeed,
} from "../../../../../react/playback/context";
import {
  isTimeUnit,
  TIME_UNITS,
  timeUnitLabels,
  useTimeUnit,
  type PlaybackMapping,
} from "../../../../../react/state/time-unit-context";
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
  minWidth: "[280px]",
});

// "1 second of playback = [n] [unit]", above the speeds.
const mappingRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  paddingX: "2.5",
  paddingY: "2",
  textStyle: "xs",
  color: "neutral.s100",
  whiteSpace: "nowrap",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
});

const UNIT_ITEMS = TIME_UNITS.map((unit) => ({
  value: unit,
  text: timeUnitLabels(unit).plural,
}));

/** A rate for the button: "1 wk/s", "0.5 wk/s", "120 wk/s". */
const formatRate = (value: number): string => `${Number(value.toPrecision(3))}`;

/** The speed with what one second of it shows: "2x · 2 wk/s", or "Max". */
export const describePlaybackRate = (
  speed: PlaybackSpeed,
  mapping: PlaybackMapping,
): string =>
  speed === Number.POSITIVE_INFINITY
    ? formatPlaybackSpeed(speed)
    : `${formatPlaybackSpeed(speed)} · ${formatRate(speed * mapping.amount)} ${timeUnitLabels(mapping.unit).short}/s`;

/**
 * What one second of playback shows at 1x. It changes how fast the replay
 * moves, never the simulation's results.
 */
const PlaybackMappingRow = ({
  mapping,
  onChange,
}: {
  mapping: PlaybackMapping;
  onChange: (mapping: PlaybackMapping) => void;
}) => (
  <div className={mappingRowStyle} data-playback-mapping>
    <span>1 second of playback =</span>
    <NumberInput
      size="xs"
      width="xs"
      hideStepper
      min={0}
      step="any"
      aria-label="Model time per second of playback"
      value={mapping.amount}
      onChange={(amount) => {
        if (amount !== null && amount > 0) {
          onChange({ ...mapping, amount });
        }
      }}
    />
    <Select
      required
      size="xs"
      aria-label="Unit of model time per second of playback"
      items={UNIT_ITEMS}
      value={mapping.unit}
      onChange={(unit) => {
        if (isTimeUnit(unit)) {
          onChange({ ...mapping, unit });
        }
      }}
    />
  </div>
);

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
  const { playbackMapping, setPlaybackMapping } = useTimeUnit();
  const computing = isComputeMode(playMode);
  const canToggle = computing ? isViewOnlyAvailable : isComputeAvailable;

  return (
    <Menu
      position="top"
      className={speedMenuStyle}
      header={
        <PlaybackMappingRow
          mapping={playbackMapping}
          onChange={setPlaybackMapping}
        />
      }
      trigger={
        <ToolbarButton
          tooltip="Playback speed"
          ariaLabel={`Playback speed ${describePlaybackRate(playbackSpeed, playbackMapping)}`}
          className={speedButtonStyle}
          style={speedButtonInlineStyle}
        >
          {describePlaybackRate(playbackSpeed, playbackMapping)}
          <Icon name="chevronDown" size="xs" />
        </ToolbarButton>
      }
      items={[
        ...allowedSpeeds.map((speed) => ({
          id: String(speed),
          text: describePlaybackRate(speed, playbackMapping),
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
