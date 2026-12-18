/** How far apart the marks across an inhibitor arc are, where it has room. */
export const tickSpacing = 13;

/**
 * The most marks one arc carries. A longer arc spaces its marks further
 * apart, so the work of drawing an arc does not grow with its length.
 */
export const mostTicks = 1000;

/**
 * How far along its path each mark of an inhibitor arc sits. The marks are
 * evenly spaced. They stay one `tickSpacing` clear of the start of the path,
 * and one clear of the last `coveredEnd` units of it, where the circle of
 * the arc lies.
 */
export const tickDistances = (
  pathLength: number,
  coveredEnd: number,
): number[] => {
  const room = pathLength - coveredEnd - 2 * tickSpacing;
  if (!Number.isFinite(room) || room <= 0) {
    return [];
  }
  const spacing = Math.max(tickSpacing, room / (mostTicks - 1));
  return Array.from(
    { length: Math.floor(room / spacing) + 1 },
    (_, index) => tickSpacing + index * spacing,
  );
};
