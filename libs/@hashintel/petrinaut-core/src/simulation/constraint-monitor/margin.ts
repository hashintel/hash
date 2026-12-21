/**
 * Computing with margins, the number a monitor works on.
 *
 * At exactly zero the sign of the zero says whether a margin holds: `0`
 * holds and `-0` does not. `a <= b` holds where the two are equal and
 * `a < b` does not, and both have the margin `b - a` there. Negation,
 * `Math.min` and `Math.max` keep the sign of a zero the way the conditions
 * need it: `not` turns one zero into the other, and of the two `Math.min`
 * gives `-0` and `Math.max` gives `0`. Comparing two margins needs
 * {@link atMost}, since `0 === -0`.
 */
import type { Margin, MarginBounds } from "../constraint-results";
import type { MonitorAggregate } from "./plan";

/** The bounds of a margin nothing is known of yet. */
export const openBounds: MarginBounds = {
  lo: Number.NEGATIVE_INFINITY,
  hi: Number.POSITIVE_INFINITY,
};

/** The margin of a comparison, with the zero that says whether it holds where its two sides are equal. */
export const marginOf = (value: number, holdsAtZero: boolean): Margin =>
  value === 0 ? (holdsAtZero ? 0 : -0) : value;

/** Whether a condition with this margin holds. */
export const holdsAt = (margin: Margin): boolean =>
  margin > 0 || Object.is(margin, 0);

/** Whether a condition with this margin does not hold. */
export const failsAt = (margin: Margin): boolean =>
  margin < 0 || Object.is(margin, -0);

/** Whether `left` is at most `right`, with `-0` below `0`. */
export const atMost = (left: Margin, right: Margin): boolean =>
  left < right ||
  (left === right && !(Object.is(left, 0) && Object.is(right, -0)));

/** The function that keeps the least or the greatest of two margins. */
export const pick = (aggregate: MonitorAggregate) =>
  aggregate === "min" ? Math.min : Math.max;

/** Whether a run settles the constraint with these bounds, and which way. */
export const verdictOf = ({ lo, hi }: MarginBounds): boolean | null =>
  holdsAt(lo) ? true : failsAt(hi) ? false : null;
