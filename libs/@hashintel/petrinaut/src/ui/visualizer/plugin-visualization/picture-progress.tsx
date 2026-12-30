import { useEffect, useState } from "react";

import { css, cx } from "@hashintel/ds-helpers/css";

import type { VisualizerProgress } from "../../plugins/plugin-visualizer";

/** A load over sooner than this, in milliseconds, shows no label: it would only flash. */
const labelDelay = 300;

const labelStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[6px]",
  width: "[200px]",
  maxWidth: "[calc(100% - 16px)]",
  color: "neutral.fg.body",
  textStyle: "xs",
  fontVariantNumeric: "tabular-nums",
});

const cornerStyle = css({
  position: "absolute",
  left: "[8px]",
  padding: "[6px 8px]",
  borderRadius: "[6px]",
  backgroundColor: "[rgba(255, 255, 255, 0.82)]",
  pointerEvents: "none",
});

const coverStyle = css({
  position: "absolute",
  inset: "[0]",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "neutral.s20",
});

const trackStyle = css({
  height: "[3px]",
  borderRadius: "[2px]",
  overflow: "hidden",
  backgroundColor: "neutral.s40",
});

const barStyle = css({
  height: "[100%]",
  borderRadius: "[2px]",
  backgroundColor: "neutral.s90",
  transition: "[width 150ms ease-out]",
  "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
});

/** How far a picture is with loading: a label in its corner, or a screen over it. */
export const PictureProgress: React.FC<{
  progress: VisualizerProgress;
  /** How far up the label stands, in pixels, clear of what is in the corner. */
  bottom: number;
  /** How much of the width the label leaves free on its right, in pixels. */
  right: number;
}> = ({ progress: { label, done, total, cover = false }, bottom, right }) => {
  const [labelled, setLabelled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLabelled(true), labelDelay);
    return () => clearTimeout(timer);
  }, []);

  const content = labelled ? (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total}`}
      className={cx(labelStyle, cover ? undefined : cornerStyle)}
      style={
        cover ? undefined : { bottom, maxWidth: `calc(100% - ${8 + right}px)` }
      }
    >
      {`${label}, ${done} of ${total}`}
      <div className={trackStyle}>
        <div
          className={barStyle}
          style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
        />
      </div>
    </div>
  ) : null;

  return cover ? (
    <div className={coverStyle} data-picture-cover>
      {content}
    </div>
  ) : (
    content
  );
};
