/**
 * The editor revisions a browser reports: a hand-edit report's `revision`
 * and a settled result's `documentRevision`. The panel computes each as
 * `hashPetrinautDocument` of the net, so the server admits only that form
 * (`isPetrinautDocumentHash`) and refuses anything else before it is stored:
 * a revision reaches the model as a fact about the editor, never as text a
 * browser chose.
 */
import { isPetrinautDocumentHash } from "@hashintel/petrinaut-core";

/** The refusal of a revision that is not a Petrinaut document hash. */
export const invalidDocumentRevision =
  "A document revision must be 64 lowercase hex digits, the editor's SHA-256 of the net.";

/**
 * Why a result's `metadata` is refused, if it is: a `documentRevision` that
 * is not an object, or whose `before` or `after` is present and not a
 * Petrinaut document hash. Metadata without a `documentRevision` passes.
 */
export const resultMetadataRefusal = (
  metadata: unknown,
): string | undefined => {
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("documentRevision" in metadata)
  )
    return undefined;
  const revision: unknown = metadata.documentRevision;
  if (
    typeof revision !== "object" ||
    revision === null ||
    Array.isArray(revision)
  )
    return invalidDocumentRevision;
  const sides = revision as Record<string, unknown>;
  return (["before", "after"] as const).every(
    (side) => sides[side] === undefined || isPetrinautDocumentHash(sides[side]),
  )
    ? undefined
    : invalidDocumentRevision;
};
