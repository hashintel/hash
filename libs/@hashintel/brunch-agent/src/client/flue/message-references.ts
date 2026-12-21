import {
  decodeTypeElementDirectiveId,
  isReferenceKind,
  referenceDirectiveFormatter,
} from "@hashintel/brunch-agent";

import type { MessageReference } from "@hashintel/brunch-agent";

const sameReference = (left: MessageReference, right: MessageReference) =>
  left.type === right.type &&
  left.id === right.id &&
  left.typeId === right.typeId &&
  left.label === right.label;

/**
 * The reference directives in a message's text, read with Brunch's directive
 * formatter, in the order they first appear. A directive of a kind Brunch
 * does not recognise stays text. A repeat of the same reference is listed
 * once; references that share only a label (or a type element's id, under
 * different types) stay apart. The formatter reads a directive without
 * `{name=…}` as one whose id is its label, and reads a directive however it
 * came to be in the text: typed by hand or written by the composer's trigger.
 */
export const messageReferences = (
  text: string,
): readonly MessageReference[] => {
  const references: MessageReference[] = [];
  for (const segment of referenceDirectiveFormatter.parse(text)) {
    if (segment.kind !== "mention" || !isReferenceKind(segment.type)) continue;
    let reference: MessageReference;
    if (segment.type === "typeElement") {
      const { id, typeId } = decodeTypeElementDirectiveId(segment.id);
      reference = {
        type: "typeElement",
        id,
        label: segment.label,
        ...(typeId === undefined ? {} : { typeId }),
      };
    } else {
      reference = { type: segment.type, id: segment.id, label: segment.label };
    }
    if (!references.some((listed) => sameReference(listed, reference)))
      references.push(reference);
  }
  return references;
};
