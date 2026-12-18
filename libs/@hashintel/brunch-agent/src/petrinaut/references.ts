import { netElementKinds } from "./petrinaut-tool-effects";

import type { DirectiveSegment } from "@assistant-ui/core";

/**
 * What a reference directive in a message can name: a net element, by the
 * kinds Brunch already names them, or a HASH entity by its full `EntityId`.
 */
const referenceKinds = [...netElementKinds, "entity"] as const;

type ReferenceKind = (typeof referenceKinds)[number];

export const isReferenceKind = (type: string): type is ReferenceKind =>
  (referenceKinds as readonly string[]).includes(type);

type DirectiveMention = Extract<DirectiveSegment, { readonly kind: "mention" }>;

/**
 * A reference directive in a message's text, read as assistant-ui's
 * directive formatter reads it: a kind Brunch recognises, an id and a label,
 * none of them verified.
 */
export type MessageReference = Omit<DirectiveMention, "kind" | "type"> & {
  readonly type: ReferenceKind;
};

/** The host's submission-context key for a message's reference directives. */
export const referencesContextKey = "references";

const isMessageReference = (value: unknown): value is MessageReference => {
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
export const parseReferences = (value: unknown): readonly MessageReference[] =>
  Array.isArray(value) && value.every(isMessageReference)
    ? value.map(({ type, id, label }) => ({ type, id, label }))
    : [];
