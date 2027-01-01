import * as v from "valibot";

const defaultEvidencedDescription =
  "It is in material the USER shared, such as a log or a document, or in the structure of a net that already existed when the agent first read it, tentative until the USER confirms it. A run, an optimization or anything else a tool produced is not evidence for the account: record what it showed in a reflection.";

/**
 * The origin enum. By default `evidenced` covers material the USER shared and
 * the net the agent found; an agent that also reads records on the USER's
 * behalf passes a description that names them.
 */
export const originSchemaWith = ({
  evidencedDescription = defaultEvidencedDescription,
}: { evidencedDescription?: string } = {}) =>
  v.pipe(
    v.union([
      v.pipe(
        v.literal("assumed"),
        v.description(
          "The agent supplied a stand-in that nothing said supports.",
        ),
      ),
      v.pipe(
        v.literal("inferred"),
        v.description("The agent derived it from what was said."),
      ),
      v.pipe(v.literal("evidenced"), v.description(evidencedDescription)),
      v.pipe(v.literal("stated"), v.description("The USER said it.")),
    ]),
    v.description(
      "Where the entry's content came from, independently of whether the USER has agreed to it. Omit for stated.",
    ),
  );

export const originSchema = originSchemaWith();

/** The statuses a new entry may have. */
export const statusSchema = v.pipe(
  v.union([
    v.pipe(
      v.literal("open"),
      v.description(
        "It matters and is not settled: unknown, declined or put off.",
      ),
    ),
    v.pipe(
      v.literal("tentative"),
      v.description(
        "The USER hedged, or the agent proposed it and the USER has not agreed yet.",
      ),
    ),
    v.pipe(
      v.literal("confirmed"),
      v.description(
        "The USER said it without hedging, or agreed when asked. Only the USER's words establish confirmation.",
      ),
    ),
    v.pipe(
      v.literal("out-of-scope"),
      v.description("The USER agreed it stays outside the model."),
    ),
  ]),
  v.description(
    "Whether the USER has agreed to this entry. Each entry's status is independent. Omit for confirmed only when the origin is stated; give it for every other origin.",
  ),
);

/** The statuses a recorded entry may have: `conflicted` is no longer offered. */
export const recordedStatusSchema = v.union([
  statusSchema,
  v.literal("conflicted"),
]);

export type Origin = v.InferOutput<typeof originSchema>;
export type Status = v.InferOutput<typeof recordedStatusSchema>;

/** What describes and bounds an entry's origin and status. */
export interface EpistemicSchemas {
  readonly origin: typeof originSchema;
  readonly status: v.GenericSchema<Status>;
}

/**
 * Origin and status fields with the common case left implicit: origin
 * defaults to `stated`, and only a stated entry may leave its status to
 * default to `confirmed`. Pair with {@link resolveStatus} on the object.
 */
export const epistemicFieldsWith = ({ origin, status }: EpistemicSchemas) => ({
  origin: v.optional(origin, "stated"),
  status: v.optional(status),
});

/** Fills a stated entry's missing status with `confirmed`; refuses any other entry without one. */
export const resolveStatus = <
  Entry extends { readonly origin: Origin; readonly status?: Status },
>() =>
  v.rawTransform<Entry, Omit<Entry, "status"> & { readonly status: Status }>(
    ({ dataset, addIssue, NEVER }) => {
      const { status, ...entry } = dataset.value;
      if (status !== undefined) return { ...entry, status };
      if (entry.origin === "stated") return { ...entry, status: "confirmed" };
      addIssue({
        message: `Give a status for an entry whose origin is ${entry.origin}; only a stated entry defaults to confirmed.`,
      });
      return NEVER;
    },
  );
