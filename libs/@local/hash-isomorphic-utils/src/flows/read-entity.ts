import type { ConditionSubject } from "./filter-condition.js";
import type { PayloadKind } from "./types.js";

/** The kinds Read entity can read a property as: the kinds its type parameter `T` allows. */
export const readEntityKinds = [
  "Text",
  "Number",
  "Boolean",
  "Date",
] as const satisfies readonly PayloadKind[];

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
