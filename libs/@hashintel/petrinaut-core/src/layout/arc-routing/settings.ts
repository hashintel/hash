/**
 * The values that shape how arcs meet their nodes. They are read on every
 * routing, so one object can be changed while a net is on screen.
 */
export type ArcRoutingSettings = {
  /**
   * The distance between neighbouring arcs on one side of a node, in canvas
   * units. A side with too little room for it shares what it has.
   */
  spacing: number;
  /**
   * How strongly an arc that arrives takes the left side of its node, and one
   * that leaves the right side. At 0 an arc takes the side that faces its
   * other node. At 1 the left or right side takes every arc from the half of
   * the canvas it faces.
   */
  sidePreference: number;
  /**
   * How far an end turns towards the other end of its arc, as a share of the
   * angle between the outline's normal and the way there.
   */
  lean: number;
  /**
   * How far the ends on one side fan out from its middle, as a share of the
   * widest fan.
   */
  fan: number;
  /** The most an end turns away from the outline's normal, in degrees. */
  maxTurn: number;
  /**
   * How much sooner an arc on the inside of a bend turns than its neighbour
   * on the outside, and how far the two arcs of a two-way pair bow apart.
   * At 0 arcs that head the same way can touch between their nodes.
   */
  stagger: number;
};

export const defaultArcRoutingSettings: ArcRoutingSettings = {
  spacing: 16,
  sidePreference: 0.5,
  lean: 0.5,
  fan: 0.5,
  maxTurn: 40,
  stagger: 1.5,
};

/** The values each setting takes, and the step a control moves it by. */
export const arcRoutingSettingRanges: Record<
  keyof ArcRoutingSettings,
  { min: number; max: number; step: number }
> = {
  spacing: { min: 8, max: 40, step: 1 },
  sidePreference: { min: 0, max: 1, step: 0.05 },
  lean: { min: 0, max: 1, step: 0.05 },
  fan: { min: 0, max: 1, step: 0.05 },
  maxTurn: { min: 0, max: 60, step: 5 },
  stagger: { min: 0, max: 2, step: 0.1 },
};

const settingKeys = Object.keys(
  defaultArcRoutingSettings,
) as (keyof ArcRoutingSettings)[];

/**
 * Settings read from storage, made whole: a value that is missing or is no
 * number takes its default, and one outside its range takes the nearest
 * value inside.
 */
export const resolveArcRoutingSettings = (
  stored: unknown,
): ArcRoutingSettings => {
  const values: Partial<Record<keyof ArcRoutingSettings, unknown>> =
    typeof stored === "object" && stored !== null ? stored : {};
  const resolved = { ...defaultArcRoutingSettings };
  for (const key of settingKeys) {
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      const { min, max } = arcRoutingSettingRanges[key];
      resolved[key] = Math.min(max, Math.max(min, value));
    }
  }
  return resolved;
};
