import { Fragment } from "react";

import { css } from "@hashintel/ds-helpers/css";

const markStyle = css({
  backgroundColor: "yellow.s40",
  color: "[inherit]",
  borderRadius: "xs",
});

/**
 * A text with some of its letters marked, such as those a search matched.
 * `positions` are the indices of the marked letters.
 */
export const MarkedText: React.FC<{
  text: string;
  positions: readonly number[] | null | undefined;
}> = ({ text, positions }) => {
  if (!positions || positions.length === 0) {
    return text;
  }
  const marked = new Set(positions);

  const runs: { start: number; text: string; isMarked: boolean }[] = [];
  let runStart = 0;
  for (let index = 1; index <= text.length; index++) {
    if (index === text.length || marked.has(index) !== marked.has(runStart)) {
      runs.push({
        start: runStart,
        text: text.slice(runStart, index),
        isMarked: marked.has(runStart),
      });
      runStart = index;
    }
  }

  return runs.map((run) =>
    run.isMarked ? (
      <mark key={run.start} className={markStyle}>
        {run.text}
      </mark>
    ) : (
      <Fragment key={run.start}>{run.text}</Fragment>
    ),
  );
};
