import * as v from "valibot";

import {
  epistemicFieldsWith,
  resolveStatus,
  originSchema,
  statusSchema,
  type EpistemicSchemas,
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

export const entitySchemaWith = (epistemics: EpistemicSchemas) =>
  v.pipe(
    v.strictObject({
      name: entityNameSchema,
      kind: entityKindSchema,
      ...epistemicFieldsWith(epistemics),
      external: v.exactOptional(
        v.pipe(
          v.literal(true),
          v.description(
            "True for a factor or effect, the control and origin of which are outside this system. Meant for the system stage: thing to device.",
          ),
        ),
      ),
      ...resolvesField,
    }),
    resolveStatus(),
    v.description(
      "An entity record. Origin and status describe its inclusion in the modelled account, independently of claims about it. The system assigns the ID.",
    ),
  );

export const entitySchema = entitySchemaWith({
  origin: originSchema,
  status: statusSchema,
});

/** An entity/update payload: omitted fields keep their values, so none defaults. */
export const entityUpdateSchemaWith = ({ origin, status }: EpistemicSchemas) =>
  v.pipe(
    v.strictObject({
      name: v.exactOptional(entityNameSchema),
      kind: v.exactOptional(
        v.pipe(
          v.picklist(entityKindNames),
          v.description(
            "What the entity now is; entity/create describes each.",
          ),
        ),
      ),
      origin: v.exactOptional(
        v.pipe(
          origin,
          v.description(
            "Where the entity's account now comes from. Give a status with any origin but stated.",
          ),
        ),
      ),
      status: v.exactOptional(
        v.pipe(
          status,
          v.description(
            "Whether the USER now agrees to the entity. Omitted, it stays as it was, even when the origin becomes stated.",
          ),
        ),
      ),
      external: v.exactOptional(
        v.pipe(
          v.boolean(),
          v.description("As on entity/create; false clears it."),
        ),
      ),
      ...resolvesField,
    }),
    v.check(
      ({ resolves: _resolves, ...changes }) => Object.keys(changes).length > 0,
      "Give at least one of name, kind, origin, status or external.",
    ),
    v.check(
      (update) =>
        update.origin === undefined ||
        update.origin === "stated" ||
        update.status !== undefined,
      "Give a status with an origin other than stated; the entity's earlier status was given to another account.",
    ),
    v.description(
      "The fields to set on the addressed entity: at least one besides resolves. Omitted fields keep their values, and the entity keeps the turn it was created in. The Ledger's log keeps the earlier version; its map shows only the current one.",
    ),
  );

export const entityUpdateSchema = entityUpdateSchemaWith({
  origin: originSchema,
  status: statusSchema,
});

export type Entity = v.InferOutput<typeof entitySchema>;
