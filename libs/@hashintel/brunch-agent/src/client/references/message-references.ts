import { defaultDirectiveFormatter } from "@assistant-ui/core";

import { isReferenceKind } from "@hashintel/brunch-agent";

import type { MessageReference } from "@hashintel/brunch-agent";

const sameReference = (left: MessageReference, right: MessageReference) =>
  left.type === right.type &&
  left.id === right.id &&
  left.label === right.label;

/**
 * The reference directives in a message's text, read with assistant-ui's
 * directive formatter, in the order they first appear. A directive of a kind
 * Brunch does not recognise stays text. A repeat of the same reference is
 * listed once; references that share only a label stay apart. The formatter
 * reads a directive without `{name=…}` as one whose id is its label, and
 * reads a directive however it came to be in the text: typed by hand or
 * written by the composer's trigger.
 */
export const messageReferences = (
  text: string,
): readonly MessageReference[] => {
  const references: MessageReference[] = [];
  for (const segment of defaultDirectiveFormatter.parse(text)) {
    if (segment.kind !== "mention" || !isReferenceKind(segment.type)) continue;
    const reference: MessageReference = {
      type: segment.type,
      id: segment.id,
      label: segment.label,
    };
    if (!references.some((listed) => sameReference(listed, reference)))
      references.push(reference);
  }
  return references;
};
