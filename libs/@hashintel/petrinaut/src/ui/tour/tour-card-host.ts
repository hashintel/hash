import { createContext } from "react";

/**
 * The element that holds the card of a tour, over the floating windows. The
 * editor gives it, and `null` until it has mounted: the card waits for it.
 * Where it is `undefined`, the canvas holds the card itself.
 */
export const TourCardHostContext = createContext<
  HTMLElement | null | undefined
>(undefined);
