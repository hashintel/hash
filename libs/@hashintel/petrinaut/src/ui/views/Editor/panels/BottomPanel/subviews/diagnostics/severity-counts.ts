import type { ProblemSeverity } from "@hashintel/petrinaut-core";

/** How many problems of each severity a list holds. */
export type SeverityCounts = Record<ProblemSeverity, number>;

export const countSeverities = (
  severities: readonly ProblemSeverity[],
): SeverityCounts => {
  const counts: SeverityCounts = { error: 0, warning: 0, info: 0 };
  for (const severity of severities) {
    counts[severity] += 1;
  }
  return counts;
};

const countOf = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Each severity a list holds, said apart: "1 error, 2 notes". */
export const describeSeverityCounts = (counts: SeverityCounts): string =>
  (
    [
      [counts.error, "error"],
      [counts.warning, "warning"],
      [counts.info, "note"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, noun]) => countOf(count, noun))
    .join(", ");
