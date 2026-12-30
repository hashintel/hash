import { createContext } from "react";

/**
 * The element that holds the card of a tour, over the floating windows. The
 * editor gives it; where there is none, the canvas holds the card itself.
 */
export const TourCardHostContext = createContext<HTMLElement | null>(null);
