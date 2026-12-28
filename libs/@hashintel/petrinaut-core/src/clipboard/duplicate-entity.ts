import { generatePetrinautId } from "../document/petrinaut-id";
import { uniqueEntityName } from "../validation/entity-name";

import type { Color, DifferentialEquation, Parameter } from "../types/sdcpn";

/**
 * `entity` under a new id and a name none of `takenNames` holds, picked the
 * way pasting picks one ("Order" becomes "Order2", "arrival_rate" becomes
 * "arrival_rate_2"). A field that holds an object is still the original's.
 */
const withNewIdentity = <Entity extends { id: string; name: string }>(
  kind: "type" | "differentialEquation" | "parameter",
  entity: Entity,
  takenNames: ReadonlySet<string>,
): Entity => ({
  ...entity,
  id: generatePetrinautId(),
  name: uniqueEntityName(kind, entity.name, takenNames),
});

/**
 * A copy of a token type that can sit beside it in the same net: a new id, a
 * new id for every element, and a name none of `takenNames` holds.
 *
 * The copy shares no object with `type`, so editing one leaves the other as it was.
 */
export const duplicateType = (
  type: Color,
  takenNames: ReadonlySet<string>,
): Color => ({
  ...withNewIdentity("type", type, takenNames),
  elements: type.elements.map((element) => ({
    ...element,
    id: generatePetrinautId(),
  })),
});

/**
 * A copy of a differential equation that can sit beside it in the same net: a
 * new id and a name none of `takenNames` holds, with the same code and arity,
 * over the same token type.
 */
export const duplicateDifferentialEquation = (
  equation: DifferentialEquation,
  takenNames: ReadonlySet<string>,
): DifferentialEquation =>
  withNewIdentity("differentialEquation", equation, takenNames);

/**
 * A copy of a parameter that can sit beside it in the same net: a new id and a
 * name none of `takenNames` holds, with the same type and default value. Code
 * reads a parameter by its name, so code that reads the original still does.
 */
export const duplicateParameter = (
  parameter: Parameter,
  takenNames: ReadonlySet<string>,
): Parameter => withNewIdentity("parameter", parameter, takenNames);
