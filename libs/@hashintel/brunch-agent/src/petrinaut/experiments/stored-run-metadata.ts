import * as v from "valibot";

import type { PackedRun } from "./stored-experiment-run";

const packedRunFormat = "brunch.petrinaut-run/1" satisfies PackedRun["format"];

/**
 * Why a settled run's result metadata holds no copy of the run: the copy is
 * over its byte budget (`"too-large"`), no record of the run was found
 * (`"no-record"`), or summarising or packing the run threw (`"failed"`).
 */
const runOmittedReasonSchema = v.picklist(["too-large", "no-record", "failed"]);

/**
 * What a settled experiment run adds to its call's result metadata: the
 * run's packed copy, or why it was left out. For a copy the schema checks
 * only that it is an object carrying the `brunch.petrinaut-run/1` format
 * tag. The tag, not the schema, guards the inner shape: a copy is typed as
 * `PackedRun`, derived from Petrinaut's own record types, and one whose tag
 * doesn't match parses as unavailable.
 */
export const storedRunMetadataSchema = v.union([
  v.object({
    run: v.custom<PackedRun>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        "format" in value &&
        value.format === packedRunFormat,
    ),
  }),
  v.object({ runOmitted: runOmittedReasonSchema }),
]);

export type StoredRunMetadata = v.InferOutput<typeof storedRunMetadataSchema>;

/**
 * The stored-run fields of a call's result metadata, or `undefined` when it
 * has neither a copy in this format nor a reason one is missing.
 */
export const parseStoredRunMetadata = (
  metadata: unknown,
): StoredRunMetadata | undefined => {
  const parsed = v.safeParse(storedRunMetadataSchema, metadata);
  return parsed.success ? parsed.output : undefined;
};
