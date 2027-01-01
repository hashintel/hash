import * as v from "valibot";

import type { JsonObject } from "@earendil-works/pi-durable";

/** A field that is left out when it is missing or its stored value does not fit `schema`. */
const optionalField = <Schema extends v.GenericSchema>(schema: Schema) =>
  v.fallback(v.optional(schema), undefined);

const textItemsSchema = v.array(v.object({ id: v.string(), text: v.string() }));

const unexplainedChangesSchema = v.array(
  v.union([
    v.object({
      kind: v.string(),
      id: v.string(),
      name: optionalField(v.string()),
      change: optionalField(v.string()),
      arcs: optionalField(v.number()),
      arcIds: optionalField(v.array(v.string())),
      typeElements: optionalField(v.number()),
      typeElementIds: optionalField(v.array(v.string())),
    }),
    v.object({ operation: v.string(), toolCallId: v.string() }),
  ]),
);

const recordedFields = {
  commitId: optionalField(v.string()),
  revision: optionalField(v.number()),
  ids: optionalField(v.array(v.string())),
  exchanges: optionalField(v.number()),
  openQuestions: optionalField(v.number()),
  owed: optionalField(textItemsSchema),
  unexplainedChanges: optionalField(unexplainedChangesSchema),
  openComments: optionalField(textItemsSchema),
  notes: optionalField(v.array(v.string())),
};

const refusedFields = {
  applied: optionalField(v.literal(false)),
  code: optionalField(v.string()),
  message: optionalField(v.string()),
  revision: optionalField(v.number()),
};

/**
 * The fields of a stored `ledger_commit` receipt a client may see, by its status. The list is written out rather than
 * taken from the shared `ledgerAppendOutputSchema`, so a field added there is not public until it is added here, and
 * words the shared schema limits to a set (a refusal's code, an element's kind) still show once they leave that set.
 */
const publicReceiptSchema = v.union([
  v.object({ status: v.literal("recorded"), ...recordedFields }),
  v.object({ status: v.literal("refused"), ...refusedFields }),
  v.object({
    status: optionalField(v.string()),
    ...recordedFields,
    ...refusedFields,
  }),
]);

/** A stored receipt as its public row shows it: the listed fields whose values are usable, and nothing else. */
export const publicReceiptOf = (output: JsonObject): JsonObject =>
  v.parse(publicReceiptSchema, output) as JsonObject;
