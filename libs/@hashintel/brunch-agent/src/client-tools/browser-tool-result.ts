import * as v from "valibot";
import { z } from "zod";

import {
  type ResolvedElementIds,
  resolvedElementIdsSchema,
} from "../petrinaut/resolved-element-ids";

/**
 * `z.json()`, except that an object property may be `undefined`: what
 * `JSON.stringify` carries without loss, dropping only those properties.
 */
const jsonLikeZodSchema: z.ZodType = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonLikeZodSchema),
    z.record(z.string(), jsonLikeZodSchema.optional()),
  ]),
);
// Check without cloning or normalizing the result; typed as the JSON received.
const jsonLikeSchema = v.custom<z.infer<ReturnType<typeof z.json>>>(
  (value) => jsonLikeZodSchema.safeParse(value).success,
  "Expected a JSON value",
);

/** The result boundary, before HTTP serialization and after receipt. */
export const browserToolResultSchema = v.object({
  output: jsonLikeSchema,
  /** Host-owned verified sidecar; canonical output remains unchanged. */
  metadata: v.optional(jsonLikeSchema),
});

/** A browser-executed result, exchanged in band with the server. */
export type ClientToolResult = Readonly<
  v.InferOutput<typeof browserToolResultSchema>
> & {
  readonly toolCallId: string;
  readonly toolName: string;
};

/**
 * How the server records a settled browser result as the tool's output in
 * history. `resolvedElementIds` is the server's, not the browser's: what the
 * call's short element IDs resolved to, present only when it used any.
 */
export type BrowserToolEnvelope = Pick<
  ClientToolResult,
  "output" | "metadata"
> & {
  readonly brunchBrowserResult: true;
  readonly resolvedElementIds?: ResolvedElementIds;
};

const browserToolEnvelopeSchema = v.object({
  ...browserToolResultSchema.entries,
  resolvedElementIds: v.optional(resolvedElementIdsSchema),
});

/** The settled browser-tool envelope a recorded tool output holds, if it is one. */
export const browserToolEnvelopeOf = (
  value: unknown,
): BrowserToolEnvelope | undefined => {
  if (
    !(
      typeof value === "object" &&
      value !== null &&
      "brunchBrowserResult" in value &&
      value.brunchBrowserResult === true &&
      "output" in value
    )
  )
    return undefined;
  const parsed = v.safeParse(browserToolEnvelopeSchema, value);
  return parsed.success
    ? { brunchBrowserResult: true, ...parsed.output }
    : undefined;
};

/**
 * The browser's own output inside a settled browser-tool envelope; any other
 * tool output is returned unchanged.
 */
export const browserToolOutput = (output: unknown): unknown => {
  const envelope = browserToolEnvelopeOf(output);
  return envelope ? envelope.output : output;
};
