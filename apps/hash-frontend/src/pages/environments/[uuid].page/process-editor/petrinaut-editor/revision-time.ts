/** The millisecond that a net's history gives a decision time. */
const revisionMillis = (time: string): number => {
  // The history has its times from Postgres, which rounds the Graph's microseconds to the
  // millisecond. `Date.parse` drops them.
  const [, belowMillisecond] = /\.\d{3}(\d)/.exec(time) ?? [];

  return Date.parse(time) + (Number(belowMillisecond ?? 0) >= 5 ? 1 : 0);
};

/**
 * Whether two decision times are of one revision of a net.
 *
 * A net's history has its times rounded to the millisecond, and the list of nets has them in the
 * Graph's full precision.
 */
export const isSameRevisionTime = (left: string, right: string): boolean =>
  revisionMillis(left) === revisionMillis(right);
