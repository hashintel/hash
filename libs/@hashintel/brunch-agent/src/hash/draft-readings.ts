/**
 * Readings of an unsent HASH draft: the route HASH's environment editor asks
 * while a signed-in person pauses typing, what it sends, and what it gets
 * back. The editor sends only the draft's words; it never waits for an
 * answer before sending a message, and the request is not a chat turn.
 *
 * `POST` with `Content-Type: application/json` and the person's HASH session
 * cookie, from one of HASH's allowed origins. Answers:
 * - 200 with a {@link HashDraftReadings} (`ambiguities` may be empty: the
 *   model found nothing worth asking about), `Cache-Control: no-store`;
 * - 400 for a body that isn't a {@link HashDraftReadingsInput};
 * - 401 without a signed-in HASH session of a completed signup;
 * - 413 for a body over the agent routes' request limit;
 * - 415 for any other content type;
 * - 429 past the per-person allowance. Its HTTP `retry-after` header is not
 *   exposed to a cross-origin script; the editor needs only the status;
 * - 502 when the model call failed or its answer wasn't readings, which is
 *   never an empty result, and for a request its caller cancelled, whose
 *   answer nobody reads;
 * - 503 when the session check or the model is unavailable.
 */

import * as v from "valibot";

import { PETRINAUT_CONTEXTUAL_USER_TEXT_MAX_LENGTH } from "../petrinaut/contextual-user-message";

/** Under the HASH agent's mount, beside the identity route. */
export const hashDraftReadingsRoute = "/agents/hash/draft-readings";

/** The draft bound a sent message has, in Unicode code points. */
export const hashDraftMaxCodePoints = PETRINAUT_CONTEXTUAL_USER_TEXT_MAX_LENGTH;

export const hashDraftReadingsInputSchema = v.strictObject({
  /** The draft's text, exactly as typed. */
  draft: v.pipe(
    v.string(),
    v.check((draft) => draft.trim().length > 0, "The draft is empty."),
    v.check(
      (draft) => Array.from(draft).length <= hashDraftMaxCodePoints,
      "The draft is too long.",
    ),
  ),
});

export type HashDraftReadingsInput = v.InferOutput<
  typeof hashDraftReadingsInputSchema
>;

export const parseHashDraftReadingsInput = (
  input: unknown,
): HashDraftReadingsInput => v.parse(hashDraftReadingsInputSchema, input);

const nonBlankText = v.pipe(
  v.string(),
  v.check((text) => text.trim().length > 0),
);

export const hashDraftReadingsSchema = v.strictObject({
  ambiguities: v.array(
    v.strictObject({
      /**
       * Words as the model copied them from the draft. Not guaranteed to
       * occur in it, or to occur once: the page places them itself.
       */
      quote: nonBlankText,
      /** Replacements for the quoted words, each stating one meaning. */
      readings: v.pipe(v.array(nonBlankText), v.minLength(2)),
    }),
  ),
});

export type HashDraftReadings = v.InferOutput<typeof hashDraftReadingsSchema>;

/** Throws on anything but readings. */
export const parseHashDraftReadings = (value: unknown): HashDraftReadings =>
  v.parse(hashDraftReadingsSchema, value);
