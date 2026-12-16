/** A reasoning block's start and, once it completed, its end. */
type ReasoningBlock = {
  readonly startedAt: number;
  readonly completedAt: number | null;
};

/**
 * Time inside reasoning blocks between `from` and `until`, both within one
 * step. A block that never completed counts as running until the step ended,
 * so inside any window that ends by then it runs to `until`. Every report of
 * reasoning time measures through this one rule: the server's chronology line,
 * and the run packet's whole-step and before-output figures. A step's blocks
 * are sequential, so the sum never exceeds the window.
 */
export const reasoningMsWithin = (
  blocks: readonly ReasoningBlock[],
  from: number,
  until: number,
): number =>
  Math.min(
    until - from,
    blocks.reduce(
      (total, block) =>
        total +
        Math.max(
          0,
          Math.min(until, block.completedAt ?? until) -
            Math.max(from, block.startedAt),
        ),
      0,
    ),
  );
