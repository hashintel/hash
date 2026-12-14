/**
 * Whether two decision times are of one revision of a net.
 *
 * A net's history has its times rounded to the millisecond, and the list of nets has them in the
 * Graph's full precision, so the two times of one revision parse up to a millisecond apart.
 */
export const isSameRevisionTime = (left: string, right: string): boolean =>
  Math.abs(Date.parse(left) - Date.parse(right)) <= 1;
