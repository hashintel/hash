/**
 * The basis query, as every agent that mounts it gives it to its model: its
 * input, its description, and the reason its result gives for each
 * disposition. An agent may mount it under a name of its own.
 */

import * as v from "valibot";

import { arcDirections } from "../../hosts/petrinaut/net-element-ids";
import { netElementKinds } from "../../hosts/petrinaut/petrinaut-tool-effects";

/** The basis query's input: one net element, by its selector. */
export const vBasisQueryInput = v.object({
  selector: v.pipe(
    v.object({
      kind: v.picklist(netElementKinds),
      name: v.optional(
        v.pipe(
          v.string(),
          v.description(
            "The element's recorded name, unique within its kind; a type element's, within its type.",
          ),
        ),
      ),
      id: v.optional(v.pipe(v.string(), v.description("The element's ID."))),
      typeId: v.optional(
        v.pipe(v.string(), v.description("For a type element: its type's ID.")),
      ),
      transitionId: v.optional(
        v.pipe(v.string(), v.description("For an arc: its transition's ID.")),
      ),
      arcDirection: v.optional(
        v.pipe(
          v.picklist(arcDirections),
          v.description(
            "For an arc: its direction relative to the transition.",
          ),
        ),
      ),
      placeId: v.optional(
        v.pipe(v.string(), v.description("For an arc: its place's ID.")),
      ),
    }),
    v.description(
      "One element by kind and its name or ID; an arc by transitionId, arcDirection and placeId.",
    ),
  ),
});
/** How the basis query names the element it asks about. */
export type BasisQuerySelector = v.InferOutput<
  typeof vBasisQueryInput
>["selector"];

/** The basis query's description. */
export const queryBasisToolDescription =
  "Use when the USER asks why a visible net element exists or is modelled as it is, instead of answering from memory. Finds the element in the latest net read, or in the net read back after a later change, and returns its recorded basis: the reflections that name the element and, behind them, the claims, entities and discharged obligations they rest on, each with its ID, and the conversation turns those records came from, each with its ID and the opening of the USER's words. Answer from that basis and cite its record IDs. Cite every returned turn too, by quoting the opening of the USER's words, never by its ID, so the USER can see what they said that the answer rests on. A claim under `superseded` was later replaced: say so, and give its replacement. The claims are given as they were recorded: one may by now be in a conflict or stale, which the Ledger map shows under its open questions. It also lists the recorded changes to the element: what each did to it (added, updated or removed), its document and Ledger revisions, and the turn it was made in. Under changesWithoutReasoning it lists those changes no reflection explains, made after the reflections it returns: say that the element was changed again in answer to the USER's words, quoting the opening of that turn, and that no reasoning was recorded for that change. A basis-recorded disposition means no reflection names the element but you changed it: say what was changed and in answer to which of the USER's words, quoting the opening of that turn, say plainly that no reasoning was recorded for it, and offer none of your own. A basis-absent disposition means no reflection names the element and you did not change it in this conversation: say plainly that its basis was not recorded rather than reconstructing one. You may point to related records, but do not offer a rationale of your own for it. A stale-read disposition means the net changed after the latest net view, a read or a change's read-back, without a later read-back: read it again, then query.";

/** The reason the basis query's result gives for each disposition. */
export const basisQueryReasons = {
  "stale-read":
    "The net changed after the latest net view without a subsequent read-back; read it again, then query.",
  "not-found":
    "The named element is absent or ambiguous in the latest net view.",
  "basis-declared":
    "Reflections name this element; the basis is what they rest on.",
  "basis-recorded":
    "No reflection names this element; its recorded changes say what Brunch changed and in which turn, not why.",
  "basis-absent":
    "No reflection names this element, and Brunch did not change it in this conversation, so its basis was not recorded.",
} as const;

/**
 * The reason a `not-found` result gives when more than one type holds an
 * element of the ID or name asked for: a type element's are its own only
 * among its type's elements.
 */
export const basisQueryAmbiguousTypeElementReason =
  "More than one type holds an element of this ID or name in the latest net view; name its type with typeId.";

/**
 * The reason a `basis-declared` result gives when no reflection names the
 * element itself but one names the element Petrinaut stores it on.
 */
export const basisDeclaredThroughParentReason =
  "No reflection names this element itself; reflections name the element Petrinaut stores it on (namedThrough), which names it. The basis is what they rest on.";

/**
 * The reason a `basis-declared` result gives when reflections name the element
 * itself and others, recorded in or after the turn of one of its changes,
 * name the element Petrinaut stores it on.
 */
export const basisDeclaredAlsoThroughParentReason =
  "Reflections name this element; others name the element Petrinaut stores it on (namedThrough), which names it, and were recorded in or after the turn of one of its changes. The basis is what they all rest on.";
