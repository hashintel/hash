/**
 * Speed limits slow play down through stretches of simulated time that would
 * otherwise pass in a few frames, such as a step a 3D close-up shows.
 *
 * Play eases into a limit and back out of it: the further the viewed time is
 * from a limited stretch, the faster play may go.
 *
 * ```
 * speed = min(chosen, limit + distance / SPEED_LIMIT_EASE)
 * ```
 *
 * `distance` is the simulated time to the start of the stretch, or since its
 * end, and zero inside it. Approaching at that speed, each frame covers a
 * share of the distance left, so play reaches the stretch at its limit.
 */

/** A stretch of simulated time that play crosses no faster than `speed`. */
export type SpeedLimitSpan = {
  /** Simulated seconds. */
  readonly start: number;
  /** Simulated seconds; `Infinity` while the stretch has not ended yet. */
  readonly end: number;
  /** The most simulated seconds per second. */
  readonly speed: number;
};

/** The limited stretches that overlap `from` to `to`, in any order. */
export type FindSpeedLimitSpans = (
  from: number,
  to: number,
) => Iterable<SpeedLimitSpan>;

/**
 * How gently play eases into and out of a limit, in wall-clock seconds: each
 * simulated second away from a stretch adds `1 / SPEED_LIMIT_EASE` to the
 * speed allowed.
 */
export const SPEED_LIMIT_EASE = 0.25;

/** How far from a stretch it can still hold play below `chosen`. */
const reachOf = (chosen: number, wallSeconds: number) =>
  chosen * Math.max(SPEED_LIMIT_EASE, wallSeconds);

const distanceTo = (time: number, span: SpeedLimitSpan) =>
  Math.max(0, span.start - time, time - span.end);

/** How fast play may go at `time`, at most `chosen`. */
export const limitedSpeed = (
  time: number,
  chosen: number,
  findSpans: FindSpeedLimitSpans,
): number => {
  if (!Number.isFinite(chosen)) {
    return chosen;
  }
  const reach = reachOf(chosen, 0);
  let speed = chosen;
  for (const span of findSpans(time - reach, time + reach)) {
    speed = Math.min(
      speed,
      span.speed + distanceTo(time, span) / SPEED_LIMIT_EASE,
    );
  }
  return speed;
};

/**
 * The simulated seconds play moves on from `time` over `wallSeconds`, at
 * most `chosen` times them; `chosen` is finite. A frame that reaches a
 * stretch enters it at the stretch's limit, however long the frame was.
 */
export const limitedAdvance = (
  time: number,
  chosen: number,
  wallSeconds: number,
  findSpans: FindSpeedLimitSpans,
): number => {
  if (wallSeconds <= 0) {
    return 0;
  }
  const reach = reachOf(chosen, wallSeconds);
  let advance = chosen * wallSeconds;
  for (const span of findSpans(time - reach, time + reach)) {
    advance = Math.min(
      advance,
      (span.speed + distanceTo(time, span) / SPEED_LIMIT_EASE) * wallSeconds,
    );
    // A frame longer than the ease, such as one after the tab was away,
    // would otherwise jump into the stretch. It has only the time left once
    // play got there, at the chosen speed at best.
    if (span.start > time) {
      const ahead = span.start - time;
      const wallSecondsLeft = Math.max(0, wallSeconds - ahead / chosen);
      advance = Math.min(advance, ahead + span.speed * wallSecondsLeft);
    }
  }
  return advance;
};
