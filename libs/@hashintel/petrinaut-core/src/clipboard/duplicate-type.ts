import { generatePetrinautId } from "../document/petrinaut-id";
import { uniqueEntityName } from "../validation/entity-name";

import type { Color } from "../types/sdcpn";

/**
 * A copy of a token type that can sit beside it in the same net: a new id, a
 * new id for every element, and a name none of `takenNames` holds, picked the
 * way pasting picks one ("Order" becomes "Order2").
 *
 * The copy shares no object with `type`, so editing one leaves the other as it was.
 */
export const duplicateType = (
  type: Color,
  takenNames: ReadonlySet<string>,
): Color => {
  // Every field of a type but `elements` is a primitive, and every field of an element is.
  return {
    ...type,
    id: generatePetrinautId(),
    name: uniqueEntityName("type", type.name, takenNames),
    elements: type.elements.map((element) => ({
      ...element,
      id: generatePetrinautId(),
    })),
  };
};
