import * as v from "valibot";
import { z } from "zod";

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

/** How the server records a settled browser result as the tool's output in history. */
export type BrowserToolEnvelope = Pick<
  ClientToolResult,
  "output" | "metadata"
> & { readonly brunchBrowserResult: true };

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
  const parsed = v.safeParse(browserToolResultSchema, value);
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

/** The key reserved, on the client only, for a browser result's metadata beside its output's own fields. */
export const browserResultMetadataKey = "brunchResultMetadata";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The browser's own output inside a settled browser-tool envelope, as
 * {@link browserToolOutput} returns it, with the envelope's metadata kept
 * beside the output's fields under a reserved key. Only a plain object output
 * can hold it; any other output loses its metadata, as it would unwrapped.
 */
export const browserToolOutputWithMetadata = (output: unknown): unknown => {
  const envelope = browserToolEnvelopeOf(output);
  if (!envelope) return output;
  const { output: bare, metadata } = envelope;
  return metadata === undefined || metadata === null || !isPlainObject(bare)
    ? bare
    : { ...bare, [browserResultMetadataKey]: metadata };
};

/**
 * A tool output as {@link browserToolOutputWithMetadata} left it, split back
 * into the browser's own output and its metadata; any other output is whole.
 */
export const browserToolResultOf = (
  output: unknown,
): { readonly output: unknown; readonly metadata?: unknown } => {
  if (!isPlainObject(output) || !(browserResultMetadataKey in output))
    return { output };
  const { [browserResultMetadataKey]: metadata, ...bare } = output;
  return { output: bare, metadata };
};

const withoutMetadata = <Part extends object>(part: Part): Part => {
  if (!("output" in part)) return part;
  const { output, metadata } = browserToolResultOf(part.output);
  return metadata === undefined ? part : { ...part, output };
};

/**
 * Messages whose tool outputs no longer hold a browser result's metadata, for
 * a display that reads outputs whole; a message with none is kept as it was.
 */
export const withoutBrowserResultMetadata = <
  Message extends { readonly parts: readonly object[] },
>(
  messages: readonly Message[],
): Message[] =>
  messages.map((message) => {
    const parts = message.parts.map(withoutMetadata);
    return parts.every((part, index) => part === message.parts[index])
      ? message
      : { ...message, parts };
  });
