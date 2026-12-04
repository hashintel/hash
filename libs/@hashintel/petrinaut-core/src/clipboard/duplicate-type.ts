import { generatePetrinautId } from "../document/petrinaut-id";
import { deduplicateName } from "./deduplicate-name";

import type { Color } from "../types/sdcpn";

/**
 * A copy of a token type that can sit beside it in the same net: a new id, a
 * new id for every element, and a name none of `existingTypeNames` holds,
 * picked the way pasting picks one ("Order" becomes "Order2").
 *
 * The copy shares no object with `type`, so editing one leaves the other as it was.
 */
export const duplicateType = (
  type: Color,
  existingTypeNames: ReadonlySet<string>,
): Color => {
  // Every field of a type but `elements` is a primitive, and every field of an element is.
  return {
    ...type,
    id: generatePetrinautId(),
    name: deduplicateName(type.name, new Set(existingTypeNames)),
    elements: type.elements.map((element) => ({
      ...element,
      elementId: generatePetrinautId(),
    })),
  };
};
