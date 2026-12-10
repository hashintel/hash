import {
  canonicalizeArcId,
  generateArcId,
  getArcEndpointKey,
  placeArcEndpoint,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import type { PetrinautAiToolInput } from "@hashintel/petrinaut-core/ai";

/**
 * Every stored id a written id can name: itself, the UUID Petrinaut converts
 * an id the model invented to, and the canonical form of an arc id written
 * from such ids. Flue keeps the model's raw arguments, while ids read from the
 * document are converted, so a reader matches a written id on all of them.
 */
export const storedIdForms = (written: string): ReadonlySet<string> =>
  new Set([written, toPetrinautId(written), canonicalizeArcId(written)]);

/** Whether `written` names the stored `id`: `id` is one of its forms. */
export const namesId = (written: unknown, id: string): boolean =>
  typeof written === "string" && storedIdForms(written).has(id);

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
