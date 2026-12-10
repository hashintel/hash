import * as v from "valibot";

/** What a call's short IDs resolved to, `{ [written]: storedId }`, recorded beside its result. */
export const resolvedElementIdsSchema = v.record(v.string(), v.string());

export type ResolvedElementIds = Readonly<
  v.InferOutput<typeof resolvedElementIdsSchema>
>;
