import * as v from "valibot";

import {
  resolveStatus,
  originSchema,
  statusSchema,
  type EpistemicSchemas,
} from "../shared/epistemics";
import {
  resolvesField,
  claimReferenceSchema,
  entityReferenceSchema,
} from "../shared/references";

const edgeSchemaWith = ({
  least = 1,
  description,
}: {
  least?: number;
  description: string;
}) =>
  v.optional(
    v.pipe(
      v.array(claimReferenceSchema),
      v.minLength(least),
      v.description(description),
    ),
  );

const claimEdgeSchemas = {
  supersedes: edgeSchemaWith({
    description:
      "Earlier claims this one replaces, because they were wrong or have changed.",
  }),
  refines: edgeSchemaWith({
    description:
      "Earlier claims this one adds a detail, an exception or a partial answer to.",
  }),
  contradicts: edgeSchemaWith({
    description:
      "Earlier claims this one gives a different answer from, while which is right, or whether both count the same thing, isn't settled.",
  }),
  reconciles: edgeSchemaWith({
    least: 2,
    description:
      "Two or more earlier claims that all hold under the one account this claim states.",
  }),
  derivedFrom: edgeSchemaWith({
    description: "Earlier claims this one was worked out from.",
  }),
};

/** How a claim can bear on earlier claims. */
export type ClaimEdge = keyof typeof claimEdgeSchemas;

export const claimEdges = Object.keys(claimEdgeSchemas) as ClaimEdge[];

export const claimSchemaWith = ({ origin, status }: EpistemicSchemas) =>
  v.pipe(
    v.strictObject({
      text: v.pipe(
        v.string(),
        v.minLength(1),
        v.description(
          "One fact or unresolved question as a short active statement, grammar optional, e.g. 'press 2 idles when hopper empty', whatever its origin. The system prompt's Claims section sets the form.",
        ),
      ),
      entities: v.pipe(
        v.array(entityReferenceSchema),
        v.description(
          "References to the entities this claim is about: existing entity IDs or $index references to entity entries in this call. At least one, unless the claim is open.",
        ),
      ),
      origin: v.optional(
        v.pipe(
          origin,
          v.description(
            "Where the claim came from, independently of whether the USER has agreed to it. Omit for stated, unless the claim has supersedes, contradicts, reconciles or derivedFrom.",
          ),
        ),
      ),
      status: v.optional(
        v.pipe(
          status,
          v.description(
            "Whether the USER has agreed to this claim. Omit for confirmed only when the origin is stated and the claim has no contradicts.",
          ),
        ),
      ),
      ...claimEdgeSchemas,
      ...resolvesField,
    }),
    v.check(
      (claim) =>
        claim.origin !== undefined ||
        (claim.supersedes ??
          claim.contradicts ??
          claim.reconciles ??
          claim.derivedFrom) === undefined,
      "Give an origin for a claim with supersedes, contradicts, reconciles or derivedFrom.",
    ),
    v.check(
      (claim) => claim.status !== undefined || claim.contradicts === undefined,
      "Give a status for a claim with contradicts.",
    ),
    v.transform(({ origin: given = "stated", ...claim }) => ({
      ...claim,
      origin: given,
    })),
    resolveStatus(),
    v.description(
      "A statement about named entities, with its source and agreement status. The system supplies its new claim ID and conversation turn; do not submit them. Revisions are new claims that supersede earlier ones. Name an earlier claim, by ID or by $index in this queue, at most once across supersedes, refines, contradicts, reconciles and derivedFrom.",
    ),
  );

export const claimSchema = claimSchemaWith({
  origin: originSchema,
  status: statusSchema,
});

export type Claim = v.InferOutput<typeof claimSchema>;
