import { use } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { EventPlaybackContext } from "../../../../../react/event-playback/context";
import { useStoreSelector } from "../../../../../react/shared/use-store";
import { SimulationContext } from "../../../../../react/simulation/context";

const slowedSpeedStyle = css({
  flexShrink: "0",
  // Holds `0.0045x`, so the controls beside it stay put while play eases.
  minWidth: "[56px]",
  paddingX: "1.5",
  paddingY: "[1px]",
  borderRadius: "md",
  textStyle: "xxs",
  fontWeight: "medium",
  textAlign: "center",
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

/**
 * The speed play goes at while a speed limit holds it below the chosen one,
 * and nothing otherwise. It changes with every frame while play eases, which
 * is why it is its own component, and no live region.
 */
export const SlowedSpeed: React.FC = () => {
  const { clock } = use(SimulationContext);
  const { playbackStore } = use(EventPlaybackContext);
  const slowedSpeed = useStoreSelector(playbackStore, (snapshot) =>
    snapshot.playState === "Playing" && snapshot.actualSpeed < snapshot.speed
      ? snapshot.actualSpeed
      : null,
  );
  return slowedSpeed === null ? null : (
    <span className={slowedSpeedStyle} title="Slowed down for a fast step">
      {formatSlowedSpeed(slowedSpeed)}
      {clock === "steps" ? "/s" : "x"}
    </span>
  );
};
