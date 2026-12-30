/**
 * The body of `POST /conversations/:conversationId/submit`: one send, `{ clientDeliveryKey, input }`, never a history.
 * `input` is strictly either a spoken turn (`{ text, context? }`) or a Ledger comment turn (`{ comments, context? }`).
 * All strings must be well-formed Unicode without NUL, `clientDeliveryKey` at most 256 JSON-encoded UTF-8 bytes, and
 * admitted `input` at most 64 KiB raw JSON-encoded UTF-8 and (for spoken turns) 32,000 Unicode code points.
 */
import * as v from "valibot";

import {
  interviewBudgetSchema,
  isSelectionItem,
  type LedgerComment,
  ledgerCommentSchema,
  parseVersionLoad,
  type PetrinautSubmissionContext,
  validatePetrinautWordSpellings,
  type VersionLoad,
} from "@hashintel/brunch-agent";
import {
  canonicalizeSelection,
  selectionItemTypes,
} from "@hashintel/petrinaut-core/selection";

import { isWellFormedText } from "../../shared/well-formed-text.ts";

export const maxDeliveryKeyBytes = 256;
export const maxInputJsonBytes = 65_536;
export const maxInputTextCodePoints = 32_000;

const jsonUtf8Bytes = (value: unknown): number =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

const exceedsCodePoints = (value: string, max: number): boolean => {
  if (value.length <= max) return false;
  let count = 0;
  for (const _ of value) {
    count += 1;
    if (count > max) return true;
  }
  return false;
};

/** Whether a raw admitted input exceeds the ingress JSON byte or spoken code-point bound. */
export const sendTooLarge = (input: {
  readonly text?: string;
  readonly comments?: readonly unknown[];
  readonly context?: unknown;
}): boolean =>
  jsonUtf8Bytes(input) > maxInputJsonBytes ||
  (input.text !== undefined &&
    exceedsCodePoints(input.text, maxInputTextCodePoints));

const wellFormedTextSchemaWith = ({ label }: { readonly label: string }) =>
  v.pipe(
    v.string(),
    v.check(
      isWellFormedText,
      `Expected ${label} of well-formed text without NUL.`,
    ),
  );

const wordsSchema = v.pipe(
  v.array(wellFormedTextSchemaWith({ label: "a word" })),
  v.rawTransform(({ dataset, addIssue, NEVER }) => {
    try {
      return validatePetrinautWordSpellings(dataset.value);
    } catch (error) {
      addIssue({
        message:
          error instanceof Error ? error.message : "Invalid word spellings.",
      });
      return NEVER;
    }
  }),
);

const versionLoadSchema = v.pipe(
  v.strictObject({
    id: v.pipe(
      wellFormedTextSchemaWith({ label: "a version load ID" }),
      v.minLength(1),
    ),
    decisionTime: wellFormedTextSchemaWith({
      label: "a version load decision time",
    }),
  }),
  v.check(
    (value) => parseVersionLoad(value) !== undefined,
    "Invalid version load.",
  ),
);

const selectionSchema = v.pipe(
  v.array(
    v.pipe(
      v.strictObject({
        type: v.picklist(selectionItemTypes),
        id: wellFormedTextSchemaWith({ label: "a selection ID" }),
      }),
      v.check((item) => isSelectionItem(item), "Invalid selection item."),
    ),
  ),
  v.transform((items) => canonicalizeSelection(items)),
);

const submissionContextSchema = v.strictObject({
  interviewBudget: v.optional(interviewBudgetSchema),
  words: v.optional(wordsSchema),
  versionLoad: v.optional(versionLoadSchema),
  selection: v.optional(selectionSchema),
});

const wellFormedLedgerCommentSchema = v.pipe(
  ledgerCommentSchema,
  v.check(
    (comment) =>
      isWellFormedText(comment.id) &&
      isWellFormedText(comment.text) &&
      (comment.quote === undefined || isWellFormedText(comment.quote)) &&
      comment.records.every(isWellFormedText),
    "Expected a comment of well-formed text without NUL.",
  ),
);

const spokenInputSchema = v.strictObject({
  text: wellFormedTextSchemaWith({ label: "input text" }),
  context: v.optional(submissionContextSchema),
});

const commentsInputSchema = v.strictObject({
  comments: v.pipe(v.array(wellFormedLedgerCommentSchema), v.minLength(1)),
  context: v.optional(submissionContextSchema),
});

const submitBodySchema = v.strictObject({
  clientDeliveryKey: v.pipe(
    wellFormedTextSchemaWith({ label: "a delivery key" }),
    v.check(
      (value) => jsonUtf8Bytes(value) <= maxDeliveryKeyBytes,
      `Expected a delivery key of at most ${maxDeliveryKeyBytes} JSON-encoded UTF-8 bytes.`,
    ),
  ),
  input: v.union([spokenInputSchema, commentsInputSchema]),
});

type SubmitInput =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly context?: PetrinautSubmissionContext;
    }
  | {
      readonly kind: "comments";
      readonly comments: readonly LedgerComment[];
      readonly versionLoad?: VersionLoad;
    };

export type SubmitBody = {
  readonly clientDeliveryKey: string;
  readonly input: SubmitInput;
  /** Whether the raw submitted `input` exceeded `maxInputJsonBytes` or `maxInputTextCodePoints`. */
  readonly tooLarge: boolean;
};

type ParsedSubmitBody =
  | { readonly kind: "body"; readonly body: SubmitBody }
  | { readonly kind: "invalid"; readonly message: string };

/**
 * The path of the first key in `value`, at any depth, that names a member of `Object.prototype`. Valibot's
 * `strictObject` takes such a key for a listed one and drops it. An object's own keys are checked before its values are
 * entered, so in a value the schema accepted only listed keys are ever followed.
 */
const inheritedKeyPath = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  if (Array.isArray(value)) {
    // JSON gives an array no keys but its indexes, and a body can hold millions: only its elements are looked at.
    for (const [index, child] of value.entries()) {
      const path = inheritedKeyPath(child);
      if (path !== undefined) {
        return `${index}.${path}`;
      }
    }
    return undefined;
  }
  const inherited = Object.keys(value).find((key) => key in Object.prototype);
  if (inherited !== undefined) {
    return inherited;
  }
  for (const [key, child] of Object.entries(value)) {
    const path = inheritedKeyPath(child);
    if (path !== undefined) {
      return `${key}.${path}`;
    }
  }
  return undefined;
};

/** A submit request's parsed JSON body as a send, or why it is not one. */
export const parseSubmitBody = (value: unknown): ParsedSubmitBody => {
  const parsed = v.safeParse(submitBodySchema, value);
  if (!parsed.success) {
    return { kind: "invalid", message: v.summarize(parsed.issues) };
  }
  const unlisted = inheritedKeyPath(value);
  if (unlisted !== undefined) {
    return { kind: "invalid", message: `Unexpected key at ${unlisted}.` };
  }
  const rawInput = (value as { readonly input: Record<string, unknown> }).input;
  // `strictObject` takes an array for an object; only `context`, whose fields are all optional, lets an empty one by.
  if (Array.isArray(rawInput.context)) {
    return {
      kind: "invalid",
      message: "Expected an object at input.context, not an array.",
    };
  }
  const tooLarge = sendTooLarge(rawInput);
  const { clientDeliveryKey, input } = parsed.output;
  if ("text" in input) {
    return {
      kind: "body",
      body: {
        clientDeliveryKey,
        tooLarge,
        input: {
          kind: "text",
          text: input.text,
          ...(input.context === undefined ? {} : { context: input.context }),
        },
      },
    };
  }
  return {
    kind: "body",
    body: {
      clientDeliveryKey,
      tooLarge,
      input: {
        kind: "comments",
        comments: input.comments,
        ...(input.context?.versionLoad === undefined
          ? {}
          : { versionLoad: input.context.versionLoad }),
      },
    },
  };
};
