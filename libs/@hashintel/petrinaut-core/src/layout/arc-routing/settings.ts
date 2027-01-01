/** The values that shape how arcs meet their nodes. */
export const arcRoutingSettings = {
  /**
   * The distance between neighbouring arcs on one side of a node, in canvas
   * units. A side with too little room for it shares what it has.
   */
  spacing: 16,
  /**
   * How strongly an arc that arrives takes the left side of its node, and one
   * that leaves the right side. At 0 an arc takes the side that faces its
   * other node. At 1 the left or right side takes every arc from the half of
   * the canvas it faces.
   */
  sidePreference: 0.5,
  /**
   * How far an end turns towards the other end of its arc, as a share of the
   * angle between the outline's normal and the way there.
   */
  lean: 0.5,
  /**
   * How far the ends on one side fan out from its middle, as a share of the
   * widest fan.
   */
  fan: 0.5,
  /** The most an end turns away from the outline's normal, in degrees. */
  maxTurn: 40,
  /**
   * How much sooner an arc on the inside of a bend turns than its neighbour
   * on the outside, and how far the two arcs of a two-way pair bow apart.
   * At 0 arcs that head the same way can touch between their nodes.
   */
  stagger: 1.5,
};

export type ArcRoutingSettings = typeof arcRoutingSettings;
