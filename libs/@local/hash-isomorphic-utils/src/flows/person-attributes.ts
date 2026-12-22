import type { ActionStepCheck } from "./types.js";

/** A value Update person can save to an attribute. */
type PersonAttributeValue = string | number | boolean;

/** The attributes Update person saves, by name. */
export type PersonAttributes = Record<string, PersonAttributeValue>;

/** The most a value can take up in Customer.io, as UTF-8. A longer one fails the whole write. */
export const maxPersonAttributeValueBytes = 1_000;

/** Attributes that identify a person or record their subscription, which an update mustn't change. */
const blockedAttributeNames = new Set([
  "id",
  "email",
  "phone",
  "anonymous_id",
  "created_at",
  "unsubscribed",
]);

/**
 * Checks the name of an attribute Update person saves, returning why it can't be saved. Identity, subscription and
 * reserved attributes are refused: `id`, `email`, `phone`, `anonymous_id` (which merges a visitor's anonymous events
 * into the person), `created_at`, `unsubscribed`, and any name that starts with `cio_` or `_`, which Customer.io keeps
 * for itself or reads as an instruction, such as `_update`.
 */
export const validatePersonAttributeName = (
  name: string,
): string | undefined => {
  if (name.trim() === "") {
    return "An attribute needs a name.";
  }

  if (name !== name.trim()) {
    return `"${name}" starts or ends with a space.`;
  }

  const lowerCaseName = name.toLowerCase();

  if (
    blockedAttributeNames.has(lowerCaseName) ||
    lowerCaseName.startsWith("cio_") ||
    lowerCaseName.startsWith("_")
  ) {
    return `"${name}" identifies the person or is kept by Customer.io, so it can't be updated here.`;
  }

  return undefined;
};

const textEncoder = new TextEncoder();

/** The attributes whose value is longer than Customer.io accepts, by name. */
export const getOversizedPersonAttributes = (
  attributes: Record<string, PersonAttributeValue | null>,
) =>
  Object.entries(attributes)
    .filter(
      ([, value]) =>
        typeof value === "string" &&
        textEncoder.encode(value).length > maxPersonAttributeValueBytes,
    )
    .map(([name]) => name);

/**
 * Checks an Update person step when the flow is defined: it must save something, and its stamp must be an attribute it
 * can save that no row sets too.
 */
export const checkUpdatePersonStep: ActionStepCheck = ({ step, report }) => {
  const { attributes, stamp } = step.inputs;

  /* The names the step saves, unless they come from elsewhere and aren't known until it runs. */
  const rowNames = !attributes
    ? []
    : attributes.kind === "person-attributes"
      ? attributes.values.map(({ attribute }) => attribute)
      : attributes.kind === "constant" &&
          typeof attributes.payload.value === "object" &&
          attributes.payload.value !== null
        ? Object.keys(attributes.payload.value)
        : null;

  if (stamp?.kind !== "constant") {
    if (!stamp && rowNames?.length === 0) {
      report(
        "attributes",
        "Add an attribute to save, or a field to stamp with the time.",
      );
    }
    return;
  }

  /* A stamp of another shape is reported as an incompatible connection. */
  if (
    stamp.payload.kind !== "Text" ||
    typeof stamp.payload.value !== "string"
  ) {
    return;
  }

  const name = stamp.payload.value;
  const error = validatePersonAttributeName(name);

  if (error) {
    report("stamp", error);
  } else if (rowNames?.includes(name)) {
    report(
      "stamp",
      `"${name}" is also saved as an attribute: stamp another field, or remove the attribute.`,
    );
  }
};
