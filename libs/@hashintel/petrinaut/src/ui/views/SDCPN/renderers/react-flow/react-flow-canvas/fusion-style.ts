import { problemStrokeColor } from "../../../../../constants/problem-severity";

import type { ProblemSeverity } from "@hashintel/petrinaut-core";

const fusionColor = "#7c3aed";

/** The colour of a fusion's lines and dot: its worst problem's, else its own. */
export const fusionStrokeColor = (
  severity: ProblemSeverity | null | undefined,
): string => problemStrokeColor(severity) ?? fusionColor;
