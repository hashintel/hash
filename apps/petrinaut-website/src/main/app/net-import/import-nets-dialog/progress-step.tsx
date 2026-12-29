import { css } from "@hashintel/ds-helpers/css";

import { NetThumbnail } from "./shared/net-thumbnail";
import { titleOf } from "./shared/wording";

import type { StoredNet } from "../stored-net";

const stepStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  paddingTop: "4",
  paddingBottom: "2",
});

const titleStyle = css({
  margin: "[0]",
  textStyle: "lg",
  fontWeight: "semibold",
  color: "fg.heading",
  textAlign: "center",
});

/** Keeps the room of the picture when no net is in hand yet. */
const stageStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[120px]",
  aspectRatio: "[56 / 40]",
  marginTop: "4",
});

const currentStyle = css({
  marginTop: "2.5",
  marginBottom: "[0]",
  maxWidth: "full",
  minHeight: "[1lh]",
  textStyle: "sm",
  fontWeight: "medium",
  color: "fg.body",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const trackStyle = css({
  width: "full",
  maxWidth: "[320px]",
  height: "[6px]",
  marginTop: "4",
  borderRadius: "full",
  backgroundColor: "neutral.s20",
  overflow: "hidden",
});

const fillStyle = css({
  display: "block",
  height: "full",
  borderRadius: "full",
  backgroundColor: "blue.s70",
  transition: "[width 220ms ease-out]",
  _motionReduce: { transition: "[none]" },
});

const countStyle = css({
  marginTop: "2",
  marginBottom: "[0]",
  textStyle: "xs",
  color: "fg.muted",
});

/**
 * The second step: the nets go by one after another, with a bar for how many
 * of them have been imported.
 */
export const ProgressStep = ({
  net,
  settled,
  total,
}: {
  /** The net being imported, or the last one once the run has ended. */
  net: StoredNet | undefined;
  settled: number;
  total: number;
}) => (
  <div className={stepStyle}>
    <h2 className={titleStyle}>Importing your nets</h2>
    <div className={stageStyle}>
      {net === undefined ? null : (
        <NetThumbnail definition={net.definition} size="large" />
      )}
    </div>
    <p className={currentStyle}>{net === undefined ? "" : titleOf(net)}</p>
    <div
      aria-label="Nets imported"
      aria-valuemax={total}
      aria-valuemin={0}
      aria-valuenow={settled}
      className={trackStyle}
      role="progressbar"
    >
      <span
        className={fillStyle}
        style={{ width: `${total === 0 ? 0 : (settled / total) * 100}%` }}
      />
    </div>
    <p className={countStyle}>
      {Math.min(settled + 1, total)} of {total}
    </p>
  </div>
);
