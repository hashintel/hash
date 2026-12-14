import { css } from "@hashintel/ds-helpers/css";

import type { ProblemSeverity } from "@hashintel/petrinaut-core";

/**
 * The text colour of a problem, read off the element's `data-severity`. An
 * attribute selector, so it wins over a colour the element's own class sets.
 */
export const problemTextStyle = css({
  "&[data-severity=error]": { color: "red.s50" },
  "&[data-severity=warning]": { color: "orange.s60" },
  "&[data-severity=info]": { color: "neutral.s60" },
});

/**
 * The same colours for a stroke drawn in SVG, where a class cannot reach.
 * `undefined` for a note or no problem: neither recolours a stroke.
 */
export const problemStrokeColor = (
  severity: ProblemSeverity | null | undefined,
): string | undefined =>
  severity === "error"
    ? "var(--colors-red-s50)"
    : severity === "warning"
      ? "var(--colors-orange-s60)"
      : undefined;
