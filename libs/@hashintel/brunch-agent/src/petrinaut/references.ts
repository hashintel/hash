import { defaultDirectiveFormatter } from "@assistant-ui/core";

import { netElementKinds } from "./petrinaut-tool-effects";

import type { DirectiveSegment } from "@assistant-ui/core";

/**
 * What a reference in a person's message can name: a net element, by the
 * kinds Brunch already names them, or a HASH entity by its full `EntityId`.
 */
export const referenceKinds = [...netElementKinds, "entity"] as const;

export type ReferenceKind = (typeof referenceKinds)[number];

export const isReferenceKind = (type: string): type is ReferenceKind =>
  (referenceKinds as readonly string[]).includes(type);

type DirectiveMention = Extract<DirectiveSegment, { readonly kind: "mention" }>;

/**
 * A reference the person chose in the composer, as the composer's directive
 * wrote it into their text: what it names, by the identity the host supplied
 * (not verified here), and the label they saw.
 */
export type ChosenReference = Omit<DirectiveMention, "kind" | "type"> & {
  readonly type: ReferenceKind;
};

/** The host's submission-context key for the references a message names. */
export const referencesContextKey = "references";

const sameReference = (left: ChosenReference, right: ChosenReference) =>
  left.type === right.type &&
  left.id === right.id &&
  left.label === right.label;

/**
 * The references a person's text names, read with the same directive
 * formatter the composer writes them with, in the order they first appear.
 * A directive of another type stays text. A repeat of the same reference is
 * listed once; references that share only a label stay apart. The formatter
 * reads a directive without `{name=…}` as one whose id is its label, so typed
 * directive syntax reads the same as a chosen reference whose id equals its
 * label.
 */
export const chosenReferences = (text: string): readonly ChosenReference[] => {
  const references: ChosenReference[] = [];
  for (const segment of defaultDirectiveFormatter.parse(text)) {
    if (segment.kind !== "mention" || !isReferenceKind(segment.type)) continue;
    const reference: ChosenReference = {
      type: segment.type,
      id: segment.id,
      label: segment.label,
    };
    if (!references.some((listed) => sameReference(listed, reference)))
      references.push(reference);
  }
  return references;
};

const isChosenReference = (value: unknown): value is ChosenReference => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const { type, id, label } = value as Record<string, unknown>;
  return (
    typeof type === "string" &&
    isReferenceKind(type) &&
    typeof id === "string" &&
    id.length > 0 &&
    typeof label === "string" &&
    label.length > 0
  );
};

/**
 * Read a message's references from untrusted submission context. A
 * submission without them, or with an invalid list, names none.
 */
export const parseReferences = (value: unknown): readonly ChosenReference[] =>
  Array.isArray(value) && value.every(isChosenReference)
    ? value.map(({ type, id, label }) => ({ type, id, label }))
    : [];
