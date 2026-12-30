import { use } from "react";

import { Icon, Slider } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { useEventPlaybackFrame } from "../../../../../react/event-playback/use-event-playback-frame";
import { useStoreSelector } from "../../../../../react/shared/use-store";
import { SimulationContext } from "../../../../../react/simulation/context";
import { usePetrinautPresentation } from "../../../../presentation/presentation-context";
import {
  describeRunPosition,
  formatRunPosition,
  stepAt,
} from "../../shared/run-position";
import { ToolbarButton } from "./toolbar-button";
import { ToolbarDivider } from "./toolbar-divider";

/** What the steppers and the scrubber are called, per clock. */
const WORDING = {
  time: {
    previous: "Previous event",
    previousLabel: "Go to the previous event",
    next: "Next event",
    nextLabel: "Go to the next event",
    slider: "Viewed simulation time",
  },
  steps: {
    previous: "Previous step",
    previousLabel: "Go to the previous step",
    next: "Next step",
    nextLabel: "Go to the next step",
    slider: "Viewed step",
  },
} as const;

// The readout is wide enough for three decimals of seconds.
const timeReadoutStyle = cva({
  base: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: "0",
    width: "[72px]",
    lineHeight: "[1.15]",
    gap: "[1px]",
    fontVariantNumeric: "tabular-nums",
    overflow: "hidden",
    whiteSpace: "nowrap",
  },
  variants: {
    compact: {
      true: { width: "[64px]" },
    },
  },
});

const elapsedTimeStyle = css({
  textStyle: "xs",
  fontWeight: "medium",
  color: "neutral.s110",
});

const timeUnitStyle = css({
  textStyle: "xxs",
  fontWeight: "normal",
  color: "neutral.s95",
});

const totalTimeStyle = css({
  textStyle: "xxs",
  color: "neutral.s95",
});

const scrubberStyle = cva({
  base: {
    width: "[clamp(140px, 24vw, 420px)]",
    flex: "[1 1 auto]",
    minWidth: "[96px]",
    maxWidth: "[100%]",
  },
  variants: {
    compact: {
      true: {
        width: "[clamp(96px, 34vw, 360px)]",
        minWidth: "[72px]",
      },
    },
  },
});

const slowedSpeedStyle = css({
  flexShrink: "0",
  paddingX: "1.5",
  paddingY: "[1px]",
  borderRadius: "md",
  textStyle: "xxs",
  fontWeight: "medium",
  color: "blue.s100",
  backgroundColor: "blue.s10",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

/** A speed below the chosen one, to two significant digits, as in `0.0045`. */
const formatSlowedSpeed = (speed: number) =>
  speed >= 10
    ? String(Math.round(speed))
    : String(Number(speed.toPrecision(2)));

/** The event an arrow key on the scrubber moves towards, or null for another key. */
const arrowDirection = (key: string): -1 | 1 | null =>
  key === "ArrowRight" || key === "ArrowUp"
    ? 1
    : key === "ArrowLeft" || key === "ArrowDown"
      ? -1
      : null;

/**
 * The part of the event controls that shows the viewed position: the
 * readout, the scrubber and the event steppers. A timed run reads in
 * seconds; an untimed one in steps, and its scrubber moves a step at a time.
 * The scrubber of a discrete run lands on its events, and its arrow keys
 * move from one to the next.
 * It re-renders on every animation frame while playing, which is why it is
 * its own component: the rest of the bar stays put.
 */
export const EventTimeControls: React.FC<{
  disabled: boolean;
  /** False where there are no events to step between, as across many runs. */
  showEventSteppers?: boolean;
}> = ({ disabled, showEventSteppers = true }) => {
  const presentation = usePetrinautPresentation();
  const { clock, continuity } = use(SimulationContext);
  const { coveredTime, playbackStore, setTime, stepToEvent } =
    use(EventPlaybackContext);
  const { time, hasPreviousEvent, hasNextEvent } = useEventPlaybackFrame();
  // Shown only while a speed limit holds play below the chosen speed.
  const slowedSpeed = useStoreSelector(playbackStore, (snapshot) =>
    snapshot.playState === "Playing" && snapshot.actualSpeed < snapshot.speed
      ? snapshot.actualSpeed
      : null,
  );
  const inSteps = clock === "steps";
  const elapsed = formatRunPosition(clock, time);
  const total = formatRunPosition(clock, coveredTime);
  const wording = WORDING[clock];
  // Between two steps the thumb stays on the one reached, as the readout does.
  const thumbAt = (position: number) => (inSteps ? stepAt(position) : position);

  return (
    <>
      {showEventSteppers ? (
        <>
          <ToolbarButton
            tooltip={wording.previous}
            onClick={() => stepToEvent(-1)}
            disabled={disabled || !hasPreviousEvent}
            ariaLabel={wording.previousLabel}
          >
            <Icon name="chevronLeft" size="sm" />
          </ToolbarButton>
          <ToolbarButton
            tooltip={wording.next}
            onClick={() => stepToEvent(1)}
            disabled={disabled || !hasNextEvent}
            ariaLabel={wording.nextLabel}
          >
            <Icon name="chevronRight" size="sm" />
          </ToolbarButton>
        </>
      ) : null}

      <div
        role="timer"
        aria-label={
          inSteps
            ? `Step ${elapsed} of ${total} computed`
            : `Elapsed ${elapsed} seconds of ${total} seconds computed`
        }
        className={timeReadoutStyle({ compact: presentation.compactControls })}
      >
        <span className={elapsedTimeStyle}>
          {inSteps ? <span className={timeUnitStyle}>Step </span> : null}
          {elapsed}
          {inSteps ? null : <span className={timeUnitStyle}> s</span>}
        </span>
        <span className={totalTimeStyle}>
          of {total}
          {inSteps ? null : " s"}
        </span>
      </div>

      {slowedSpeed === null ? null : (
        // Not a live region: it changes with every frame while play eases.
        <span className={slowedSpeedStyle} title="Slowed down for a fast step">
          {formatSlowedSpeed(slowedSpeed)}
          {inSteps ? "/s" : "x"}
        </span>
      )}

      <div className={scrubberStyle({ compact: presentation.compactControls })}>
        <Slider
          aria-label={wording.slider}
          type="dot"
          size="xs"
          tone="brand"
          min={0}
          max={coveredTime}
          step={inSteps ? 1 : "any"}
          value={thumbAt(time)}
          disabled={disabled || coveredTime === 0}
          formatValue={(position) => describeRunPosition(clock, position)}
          onDrag={(position) => {
            setTime(position);
            return thumbAt(playbackStore.get().time);
          }}
          onKeyDown={(event) => {
            // A fixed jump may reach no event in a discrete run
            const direction = arrowDirection(event.key);
            if (
              direction !== null &&
              showEventSteppers &&
              continuity === "discrete"
            ) {
              event.preventDefault();
              stepToEvent(direction);
            }
          }}
        />
      </div>

      <ToolbarDivider />
    </>
  );
};
