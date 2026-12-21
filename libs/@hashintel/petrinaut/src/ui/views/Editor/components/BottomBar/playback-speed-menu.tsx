import { use } from "react";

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
import { usePetrinautPresentation } from "../../../shared/presentation-context";
import { ToolbarButton } from "./toolbar-button";

import type { PlayMode } from "@hashintel/petrinaut-core";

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

export type PlaybackSpeedMenuProps = {
  allowedSpeeds?: readonly PlaybackSpeed[];
};

/**
 * The playback speed as a video player shows it: the current speed is the
 * button's label, and pressing it lists the speeds to pick from. Below them,
 * the play modes: play the steps already computed, or compute while playing,
 * a little ahead or as fast as possible. Both are about how playback shows
 * frames.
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
  const { compactControls } = usePetrinautPresentation();
  const { playbackMapping, setPlaybackMapping } = useTimeUnit();
  const computeUnavailable = isComputeAvailable
    ? undefined
    : "Not available when simulation is complete";
  const playModes: {
    mode: PlayMode;
    text: string;
    icon: "play" | "chartLine" | "rightToLine";
    available: boolean;
    unavailable: string | undefined;
  }[] = [
    {
      mode: "viewOnly",
      text: "Play computed steps only",
      icon: "play",
      available: isViewOnlyAvailable,
      unavailable: isViewOnlyAvailable
        ? undefined
        : "Available when there are computed frames",
    },
    {
      mode: "computeBuffer",
      text: "Play + compute buffer",
      icon: "chartLine",
      available: isComputeAvailable,
      unavailable: computeUnavailable,
    },
    {
      mode: "computeMax",
      text: "Play + compute max",
      icon: "rightToLine",
      available: isComputeAvailable,
      unavailable: computeUnavailable,
    },
  ];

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
        ...(compactControls
          ? []
          : [
              {
                id: "play-mode",
                label: "When pressing play",
                items: playModes.map((option) => ({
                  id: option.mode,
                  text: option.text,
                  icon: option.icon,
                  description: option.unavailable,
                  selected: playMode === option.mode,
                  selectedStyle: "tick" as const,
                  disabled: !option.available,
                  onClick: () => setPlayMode(option.mode),
                })),
              },
            ]),
      ]}
    />
  );
};
