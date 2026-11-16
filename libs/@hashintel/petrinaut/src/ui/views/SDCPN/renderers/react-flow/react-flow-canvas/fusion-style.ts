import { css } from "@hashintel/ds-helpers/css";

import { problemStrokeColor } from "../../../../../constants/problem-severity";

import type { ProblemSeverity } from "@hashintel/petrinaut-core";

const fusionColor = "#7c3aed";

/** The colour of a fusion's lines and dot: its worst problem's, else its own. */
export const fusionStrokeColor = (
  severity: ProblemSeverity | null | undefined,
): string => problemStrokeColor(severity) ?? fusionColor;

/** The pill a fusion's name shows in, on its knot or over its junction. */
export const fusionNameStyle = css({
  paddingX: "[8px]",
  height: "[20px]",
  display: "flex",
  alignItems: "center",
  borderRadius: "full",
  border: "[1px solid #ddd6fe]",
  backgroundColor: "[white]",
  color: "[#4c1d95]",
  fontSize: "[11px]",
  fontWeight: "medium",
  whiteSpace: "nowrap",
  pointerEvents: "none",
});
