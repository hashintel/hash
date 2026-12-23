import * as v from "valibot";

import {
  epistemicFieldsWith,
  resolveStatus,
  originSchema,
  statusSchema,
} from "../shared/epistemics";
import { resolvesField } from "../shared/references";
import { describeEntityKind, entityKindNames } from "./entity-kinds";

export const entityNameSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.description("A name for the entity in the USER's terms."),
);

export const entityKindSchema = v.pipe(
  v.union(
    entityKindNames.map((kind) =>
      v.pipe(v.literal(kind), v.description(describeEntityKind(kind))),
    ),
  ),
  v.description(
    "What the entity is, not the role a claim gives it. Any kind can occur more than once.",
  ),
);

export const entitySchemaWith = ({ origin }: { origin: typeof originSchema }) =>
  v.pipe(
    v.strictObject({
      name: entityNameSchema,
      kind: entityKindSchema,
      ...epistemicFieldsWith({ origin }),
      ...resolvesField,
    }),
    resolveStatus(),
    v.description(
      "An entity record. Origin and status describe its inclusion in the modelled account, independently of claims about it. The system assigns the ID.",
    ),
  );

export const entitySchema = entitySchemaWith({ origin: originSchema });

/** An entity/update payload: it replaces every field, so no field defaults. */
export const entityUpdateSchemaWith = ({
  origin,
}: {
  origin: typeof originSchema;
}) =>
  v.pipe(
    v.strictObject({
      name: entityNameSchema,
      kind: entityKindSchema,
      origin: v.pipe(
        origin,
        v.description("Where the entity's account now comes from. Required."),
      ),
      status: v.pipe(
        statusSchema,
        v.description("Whether the USER now agrees to the entity. Required."),
      ),
      ...resolvesField,
    }),
    v.description(
      "The addressed entity as it now stands. This payload replaces every field, origin and status included, and the entity keeps the turn it was created in. The Ledger's log keeps the earlier version; its map shows only the current one.",
    ),
  );

export const entityUpdateSchema = entityUpdateSchemaWith({
  origin: originSchema,
});

export type Entity = v.InferOutput<typeof entitySchema>;
