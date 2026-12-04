import { validateBaseUrl } from "@blockprotocol/type-system";

import type { ConditionSubject } from "./filter-condition.js";
import type { ActionStepCheck, PayloadKind } from "./types.js";

/** The kinds Read entity can read a property as: the kinds its type parameter `T` allows. */
export const readEntityKinds = [
  "Text",
  "Number",
  "Boolean",
  "Date",
] as const satisfies readonly PayloadKind[];

export type ReadEntityKind = (typeof readEntityKinds)[number];

/**
 * A property of an entity to read: a Filter condition's entity property subject, without the kind to read it as.
 *
 * That kind is the step's type argument `T`, not part of the property, so that the flow's validator knows it without
 * access to the ontology. Read entity checks the value has it when it runs.
 */
export type EntityProperty = Omit<
  Extract<ConditionSubject, { kind: "entityProperty" }>,
  "payloadKind"
>;

/** Checks the property a Read entity step reads, returning why it's invalid. */
export const validateEntityProperty = (
  property: EntityProperty,
): string | undefined => {
  /* Persisted definitions may be malformed. */
  if ((property as EntityProperty | null)?.kind !== "entityProperty") {
    return "The property to read must be an entity property subject.";
  }
  if (
    typeof property.propertyTypeBaseUrl !== "string" ||
    validateBaseUrl(property.propertyTypeBaseUrl).type !== "Ok"
  ) {
    return "The property to read requires a property type base URL.";
  }
  return undefined;
};

/** Checks a Read entity step's `property` input when the flow is defined, if it's a constant. */
export const checkReadEntityInputs: ActionStepCheck = ({ step, report }) => {
  const { property } = step.inputs;

  /* A constant of another kind is reported as an incompatible connection. */
  if (
    property?.kind !== "constant" ||
    property.payload.kind !== "EntityProperty"
  ) {
    return;
  }

  const error = validateEntityProperty(
    property.payload.value as EntityProperty,
  );

  if (error) {
    report("property", error);
  }
};
