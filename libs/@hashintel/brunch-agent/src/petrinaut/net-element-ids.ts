import {
  generateArcId,
  getArcEndpointKey,
  placeArcEndpoint,
} from "@hashintel/petrinaut-core";

import type { PetrinautAiToolInput } from "@hashintel/petrinaut-core/ai";

/**
 * Whether `written` names the net element stored under `id`. The document
 * stores an element under the ID it was written with, so the two are compared
 * as they are, case included.
 */
export const namesId = (written: unknown, id: string): boolean =>
  written === id;

/** An arc by its endpoints, as the arc actions identify it. */
export interface ArcElement {
  readonly transitionId: string;
  readonly arcDirection: PetrinautAiToolInput<"removeArc">["arcDirection"];
  readonly placeId: string;
}

/** Every arc direction, relative to the arc's transition. */
export const arcDirections = [
  "input",
  "output",
] as const satisfies readonly ArcElement["arcDirection"][];

/** The ID Petrinaut generates for an arc, which `deleteItemsByIds` uses. */
export const generatedArcId = (arc: ArcElement): string => {
  const place = getArcEndpointKey(placeArcEndpoint(arc.placeId));
  return arc.arcDirection === "input"
    ? generateArcId({ inputId: place, outputId: arc.transitionId })
    : generateArcId({ inputId: arc.transitionId, outputId: place });
};
