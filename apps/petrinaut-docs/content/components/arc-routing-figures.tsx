/**
 * The figures of the arc routing guide, as a page embeds them. Each routes
 * its arcs with Petrinaut Core, and loads with the part of the core it runs
 * when it first comes near the viewport.
 */

import { lazyFigure } from "./lazy-figure";

/** Which side of a node an arc takes, by where its other end is. */
export const ArcSideDial = lazyFigure(
  "The side an arc takes",
  async () => (await import("./arc-routing-figures/side-dial")).SideDial,
);

/** A small net to drag about, with a slider for each routing value. */
export const ArcRoutingPlayground = lazyFigure(
  "Arc routing playground",
  async () => (await import("./arc-routing-figures/playground")).Playground,
);
