/**
 * The number a monitor computes with: how far a condition is from changing
 * sides. Above zero it holds, below zero it does not.
 *
 * At exactly zero the sign of the zero says which: `0` holds and `-0` does
 * not. `a <= b` holds where the two are equal and `a < b` does not, and both
 * have the margin `b - a` there. Negation, `Math.min` and `Math.max` keep the
 * sign of a zero the way the conditions need it: `not` turns one zero into
 * the other, and of the two `Math.min` gives `-0` and `Math.max` gives `0`.
 * Comparing two margins needs {@link atMost}, since `0 === -0`.
 */
export type Margin = number;

/** Bounds on a margin. The two are the same number once a run has settled it. */
export type MarginBounds = { lo: Margin; hi: Margin };

export const openBounds: MarginBounds = {
  lo: Number.NEGATIVE_INFINITY,
  hi: Number.POSITIVE_INFINITY,
};

/** The margin of a comparison, with the zero that says whether it holds where its two sides are equal. */
export const marginOf = (value: number, holdsAtZero: boolean): Margin =>
  value === 0 ? (holdsAtZero ? 0 : -0) : value;

export const holdsAt = (margin: Margin): boolean =>
  margin > 0 || Object.is(margin, 0);

export const failsAt = (margin: Margin): boolean =>
  margin < 0 || Object.is(margin, -0);

/** Whether `left` is at most `right`, with `-0` below `0`. */
export const atMost = (left: Margin, right: Margin): boolean =>
  left < right ||
  (left === right && !(Object.is(left, 0) && Object.is(right, -0)));

/** Whether a run settles the constraint with these bounds, and which way. */
export const verdictOf = ({ lo, hi }: MarginBounds): boolean | null =>
  holdsAt(lo) ? true : failsAt(hi) ? false : null;
