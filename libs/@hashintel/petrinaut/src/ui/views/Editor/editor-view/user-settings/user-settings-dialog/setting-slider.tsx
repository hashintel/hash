import { css } from "@hashintel/ds-helpers/css";

import type { AriaAttributes } from "react";

const controlStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2.5",
});

const valueStyle = css({
  minWidth: "[40px]",
  textAlign: "right",
  fontSize: "xs",
  fontVariantNumeric: "tabular-nums",
  color: "neutral.fg.body",
});

const thumbStyles = {
  width: "[12px]",
  height: "[12px]",
  borderRadius: "full",
  border: "[1px solid rgba(255, 255, 255, 0.6)]",
  background: "blue.s90",
  boxShadow: "[0 1px 3px rgba(37, 99, 235, 0.3)]",
  cursor: "pointer",
} as const;

const rangeStyle = css({
  width: "[132px]",
  height: "[4px]",
  margin: "0",
  appearance: "none",
  borderRadius: "full",
  background: "neutral.s40",
  cursor: "pointer",
  outline: "none",
  "&::-webkit-slider-thumb": { appearance: "none", ...thumbStyles },
  "&::-moz-range-thumb": thumbStyles,
  "&:focus-visible": {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[4px]",
  },
});

/**
 * A number setting as a slider, with its value written beside it. The
 * setting changes with every move of the thumb, so what it shapes follows
 * the drag.
 */
export const SettingSlider = ({
  value,
  min,
  max,
  step,
  format,
  onChange,
  ...aria
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  /** The value as the text beside the slider, and as a screen reader says it. */
  format: (value: number) => string;
  onChange: (value: number) => void;
} & AriaAttributes) => (
  <div className={controlStyle}>
    <span className={valueStyle} aria-hidden>
      {format(value)}
    </span>
    <input
      {...aria}
      type="range"
      className={rangeStyle}
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={format(value)}
      onChange={(event) => onChange(event.target.valueAsNumber)}
    />
  </div>
);
