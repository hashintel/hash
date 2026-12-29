import * as v from "valibot";

import {
  resolvesField,
  claimReferenceSchema,
  entityReferenceSchema,
  obligationReferenceSchema,
} from "../shared/references";

export const netElementAddressSchema = v.pipe(
  v.strictObject({
    id: v.pipe(
      v.string(),
      v.minLength(1),
      v.description(
        "The ID you gave the element when you created it, or for an element you did not create the ID from an inspection; never a display name or Ledger entity ID.",
      ),
    ),
    typeId: v.optional(
      v.pipe(
        v.string(),
        v.minLength(1),
        v.description("For a type element: its type's ID."),
      ),
    ),
  }),
  v.description(
    "An address of an observed net element: its ID, and for a type element its type's ID too. The system looks up the element's kind.",
  ),
);

export const reflectionSchema = v.pipe(
  v.strictObject({
    text: v.pipe(
      v.string(),
      v.minLength(1),
      v.description(
        "One clause of about twenty words: why an accepted change was made, or what the referenced net elements stand in for, approximate or omit. Leave out what is recorded elsewhere: the change itself, element descriptions, the claims it cites, tool outcomes (accepted, read back, diagnostics clean, not yet run) and revision IDs. A stand-in or approximation a reported result rests on also gets an obligation entry in the same call, naming the run that would test it.",
      ),
    ),
    netElements: v.optional(
      v.pipe(
        v.array(netElementAddressSchema),
        v.description(
          "Addresses of the observed net elements this reflection concerns.",
        ),
      ),
    ),
    claims: v.optional(
      v.pipe(
        v.array(claimReferenceSchema),
        v.description(
          "References to the claims this reflection addresses: existing claim IDs or $index references to claim entries in this call.",
        ),
      ),
    ),
    entities: v.optional(
      v.pipe(
        v.array(entityReferenceSchema),
        v.description(
          "References to the entities this reflection concerns that its claims do not already reach: existing entity IDs or $index references to entity entries in this call.",
        ),
      ),
    ),
    discharges: v.optional(
      v.pipe(
        v.array(obligationReferenceSchema),
        v.description(
          "Obligations this reflection discharges: existing obligation IDs or $index references to obligation entries in this call. The text names the run, calculation or inspection that met each one, with its observed result, the USER's explicit waiver, or the model change that left no result resting on it.",
        ),
      ),
    ),
    ...resolvesField,
  }),
  v.check(
    (reflection) =>
      (reflection.netElements?.length ?? 0) +
        (reflection.claims?.length ?? 0) +
        (reflection.entities?.length ?? 0) +
        (reflection.discharges?.length ?? 0) >
      0,
    "A reflection must reference at least one net element, claim, entity or obligation.",
  ),
  v.description(
    "Reflect on the constructed net: an accepted change, what net elements represent, or a consequential approximation or omission. Anchor it with at least one net element, claim or entity reference. The system supplies the reflection ID, conversation turn and change provenance. This neither executes a net change nor confirms any claim; epistemic status lives on the referenced claims and entities.",
  ),
);

export type NetElementAddress = v.InferOutput<typeof netElementAddressSchema>;
export type Reflection = v.InferOutput<typeof reflectionSchema>;
