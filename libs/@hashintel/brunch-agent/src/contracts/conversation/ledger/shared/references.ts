import * as v from "valibot";

export const entityIdGrammar = String.raw`e(?:0|[1-9]\d*)`;

export const entityIdSchema = v.pipe(
  v.string(),
  v.regex(new RegExp(`^${entityIdGrammar}$`)),
  v.brand("EntityId"),
  v.description("An existing entity ID issued by the system, such as e23."),
);

export const claimIdSchema = v.pipe(
  v.string(),
  v.regex(/^c(?:0|[1-9]\d*)$/),
  v.brand("ClaimId"),
  v.description("An existing claim ID issued by the system, such as c45."),
);

const localReferenceSchema = v.pipe(
  v.string(),
  v.regex(/^\$(?:0|[1-9]\d*)$/),
  v.brand("LocalReference"),
  v.description(
    "A reference to the zero-based position in this call's entire entries queue, such as $0. Use only in reference fields, never in a route.",
  ),
);

export const entityReferenceSchema = v.pipe(
  v.union([entityIdSchema, localReferenceSchema]),
  v.description(
    "An existing entity ID (e23), or a same-call queue reference ($0) whose target is an entity entry.",
  ),
);

export const claimReferenceSchema = v.pipe(
  v.union([claimIdSchema, localReferenceSchema]),
  v.description(
    "An existing claim ID (c45), or a same-call queue reference ($1) whose target is a claim entry.",
  ),
);

export const obligationIdSchema = v.pipe(
  v.string(),
  v.regex(/^o(?:0|[1-9]\d*)$/),
  v.brand("ObligationId"),
  v.description("An existing obligation ID issued by the system, such as o7."),
);

// Numeric IDs remain readable in stored conversations; new browser comments use UUIDs.
export const commentIdGrammar = String.raw`n(?:0|[1-9]\d*|-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})`;

const commentIdPattern = new RegExp(`^${commentIdGrammar}$`);

/**
 * The comments an entry addresses; every payload route accepts it. A host may
 * show the model each comment ID in another form, such as a shortened alias it
 * expands before validation, so the shape of the ID is checked here and not
 * shown as a JSON Schema pattern.
 */
export const resolvesField = {
  resolves: v.optional(
    v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.check(
            (id) => commentIdPattern.test(id),
            (issue) =>
              `Invalid comment ID: Expected the ID of one of the USER's Ledger comments, copied exactly as the comment shows it, but received ${issue.received}`,
          ),
        ),
      ),
      v.description(
        "Exact IDs of the USER's Ledger comments this entry addresses. Copy each ID exactly as the comment shows it; do not assign one. Resolve a comment with the entry that acts on it; a comment you answer with a question stays open until the USER replies.",
      ),
    ),
  ),
};

export const obligationReferenceSchema = v.pipe(
  v.union([obligationIdSchema, localReferenceSchema]),
  v.description(
    "An existing obligation ID (o7), or a same-call queue reference ($2) whose target is an obligation entry.",
  ),
);
