/**
 * The issues the HashQL compiler and runtime report for a program.
 *
 * A {@link Diagnostic} reaches a caller in two places. The `Diagnostics` reason of a {@link @local/hashql#ClientError.ClientError | `ClientError`} holds the diagnostics of a program that failed. The `advisories` of an {@link @local/hashql#Client.Output | `Output`} hold each {@link Advisory} of a program that ran.
 *
 * `category` and `severity` are stable, and a program can read them. `title`, the {@link Label | labels} and the {@link Message | messages} address a person, and their wording changes between versions.
 *
 * A {@link Span} locates a label or a {@link Patch} in the J-Expr text that {@link @local/hashql#Client.run | `Client.run`} sent for the program or for the values of its inputs. {@link @local/hashql#Program.compile | `Program.compile`} returns the text of the program.
 *
 * {@link Diagnostic} and {@link Advisory} are also the schemas that decode what the endpoint sends into these types.
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
import {
  Option,
  Predicate,
  Schema,
  SchemaTransformation,
  Struct,
} from "effect";

/**
 * How much an issue weighs, from debugging information to an error in the compiler itself.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Severity {
  /** The stable name of the level. */
  readonly id: Severity.Id;
  /** The rank of the level, higher for a heavier one. A code of 400 or more fails the program. */
  readonly code: number;
  /** The name of the level for display, such as `Error`. */
  readonly name: string;
  /** What the level means, in a sentence. */
  readonly description: string;
  /** The color a terminal renders the level in, as the hexadecimal code `#RRGGBB`. */
  readonly color: string;
}

export declare namespace Severity {
  /** Every level, from the heaviest to the lightest. `ice` is an error in the compiler itself, and `ice`, `fatal` and `error` fail a program. */
  export type Id = "ice" | "fatal" | "error" | "warning" | "note" | "debug";

  /** A {@link Severity} that does not fail a program. */
  export interface Advisory extends Severity {
    readonly id: "warning" | "note" | "debug";
  }
}

/**
 * A range of the J-Expr text of a program or of the values of its inputs.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Span {
  /** The text the range is in: `query` for the program, `inputs` for the values of its inputs. */
  readonly location: "query" | "inputs";
  /** The range in UTF-8 bytes of that text, from `start` up to `end` without it. The offsets differ from the indices of a JavaScript string after the first character outside ASCII. */
  readonly range: { readonly start: number; readonly end: number };
  /** The RFC 6901 JSON Pointer of the innermost JSON value that contains the range, relative to the program or to the object of input values. It is `undefined` when the endpoint finds no such value. */
  readonly pointer: string | undefined;
}

/**
 * A place a {@link Diagnostic} points at, with the text that explains it.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Label {
  /** `Primary` for the place the diagnostic is about, and `Secondary` for a place that adds context. */
  readonly kind: "Primary" | "Secondary";
  readonly message: string;
  /** Whether a renderer emphasizes the place. */
  readonly highlight: boolean;
  /** Where the label points, or `undefined` for a place in neither text of the request. */
  readonly span: Span | undefined;
}

/**
 * A replacement for a range of the text.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Patch {
  /** The range to replace, or `undefined` for a range in neither text of the request. */
  readonly span: Span | undefined;
  readonly replacement: string;
}

/**
 * The patches a {@link Message} suggests.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Suggestions {
  readonly patches: readonly Patch[];
  /** A text that follows the patches, such as a caveat of the change. */
  readonly trailer: string | undefined;
}

/**
 * The style a terminal renders the text of a {@link Message} in.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Style {
  /** The color of the text, as the hexadecimal code `#RRGGBB`. */
  readonly foreground: string | undefined;
  /** The color behind the text, as the hexadecimal code `#RRGGBB`. */
  readonly background: string | undefined;
  /** The color of the underline, as the hexadecimal code `#RRGGBB`. */
  readonly underline: string | undefined;
  readonly effects: readonly Style.Effect[];
}

export declare namespace Style {
  /** A text attribute of a terminal. */
  export type Effect =
    | "bold"
    | "dimmed"
    | "italic"
    | "underline"
    | "double-underline"
    | "curly-underline"
    | "dotted-underline"
    | "dashed-underline"
    | "blink"
    | "invert"
    | "hidden"
    | "strikethrough";
}

/**
 * A text that follows the labels of a {@link Diagnostic}.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Message {
  /** `Note` for background on the issue, and `Help` for a way to resolve it. */
  readonly kind: "Note" | "Help";
  readonly contents: string;
  readonly style: Style | undefined;
  readonly suggestions: Suggestions | undefined;
}

/**
 * An issue the HashQL compiler or runtime reports for a program, of any severity.
 *
 * @example <caption>Summarize a diagnostic with the place it is about.</caption>
 * ```ts
 * import type { Diagnostic } from "@local/hashql";
 *
 * const summary = ({
 *   category,
 *   title,
 *   labels,
 * }: Diagnostic.Diagnostic): string => {
 *   const span = labels.find(({ kind }) => kind === "Primary")?.span;
 *
 *   return span === undefined
 *     ? (title ?? category)
 *     : `${title ?? category} (${span.location}${span.pointer ?? ""})`;
 * };
 * ```
 *
 * @category Models
 * @since 0.1.0
 */
export interface Diagnostic {
  /** The kind of issue, as a path such as `hashql::lowering::type-checking::type-mismatch`. */
  readonly category: string;
  readonly severity: Severity;
  /** The summary of the issue. Use `category` for a diagnostic without one. */
  readonly title: string | undefined;
  /** The places the diagnostic points at, the primary one first. */
  readonly labels: readonly Label[];
  readonly messages: readonly Message[];
}

/**
 * A {@link Diagnostic} that did not fail its program: a warning, a note or debugging information.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Advisory extends Diagnostic {
  readonly severity: Severity.Advisory;
}

/** A member the endpoint omits or sends as `null`, which decodes to `undefined`. */
const absent = <S extends Schema.Constraint>(
  schema: S,
): Schema.decodeTo<
  Schema.UndefinedOr<Schema.toType<S>>,
  Schema.optionalKey<Schema.NullOr<S>>
> =>
  Schema.optionalKey(Schema.NullOr(schema)).pipe(
    Schema.decodeTo(
      Schema.UndefinedOr(Schema.toType(schema)),
      SchemaTransformation.transformOptional<
        S["Type"] | undefined,
        S["Type"] | null
      >({
        decode: (member) =>
          Option.some(
            Option.getOrUndefined(Option.filter(member, Predicate.isNotNull)),
          ),
        encode: Option.flatMap(Option.fromUndefinedOr),
      }),
    ),
  );

const Color = Schema.String.check(Schema.isPattern(/^#[0-9A-F]{6}$/u));

const Offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const Severity = Schema.Struct({
  id: Schema.Literals(["ice", "fatal", "error", "warning", "note", "debug"]),
  code: Schema.Int,
  name: Schema.String,
  description: Schema.String,
  color: Color,
});

const Span = Schema.Struct({
  location: Schema.Literals(["query", "inputs"]),
  range: Schema.Struct({ start: Offset, end: Offset }),
  pointer: absent(Schema.String),
});

const Label = Schema.Struct({
  kind: Schema.Literals(["Primary", "Secondary"]),
  message: Schema.String,
  highlight: Schema.Boolean,
  span: absent(Span),
});

const Patch = Schema.Struct({
  span: absent(Span),
  replacement: Schema.String,
});

const Suggestions = Schema.Struct({
  patches: Schema.Array(Patch),
  trailer: absent(Schema.String),
});

const Style = Schema.Struct({
  foreground: absent(Color),
  background: absent(Color),
  underline: absent(Color),
  effects: Schema.Array(
    Schema.Literals([
      "bold",
      "dimmed",
      "italic",
      "underline",
      "double-underline",
      "curly-underline",
      "dotted-underline",
      "dashed-underline",
      "blink",
      "invert",
      "hidden",
      "strikethrough",
    ]),
  ),
});

const Message = Schema.Struct({
  kind: Schema.Literals(["Note", "Help"]),
  contents: Schema.String,
  style: absent(Style),
  suggestions: absent(Suggestions),
});

// The endpoint wraps the labels and the messages in an object of one member each.
const Labels = Schema.Struct({ labels: Schema.Array(Label) }).pipe(
  Schema.decodeTo(
    Schema.Array(Schema.toType(Label)),
    SchemaTransformation.transform({
      decode: ({ labels }) => labels,
      encode: (labels) => ({ labels }),
    }),
  ),
);

const Messages = Schema.Struct({ messages: Schema.Array(Message) }).pipe(
  Schema.decodeTo(
    Schema.Array(Schema.toType(Message)),
    SchemaTransformation.transform({
      decode: ({ messages }) => messages,
      encode: (messages) => ({ messages }),
    }),
  ),
);

const DiagnosticFromSent = Schema.Struct({
  category: Schema.String,
  severity: Severity,
  title: absent(Schema.String),
  labels: Labels,
  messages: Messages,
});

const AdvisoryFromSent = DiagnosticFromSent.mapFields(
  Struct.assign({
    severity: Severity.mapFields(
      Struct.assign({ id: Schema.Literals(["warning", "note", "debug"]) }),
    ),
  }),
);

/**
 * Decodes a diagnostic as the endpoint sends it into a {@link Diagnostic}, and encodes a diagnostic back into that form.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Diagnostic: Schema.Codec<
  Diagnostic,
  typeof DiagnosticFromSent.Encoded
> = DiagnosticFromSent;

/**
 * Decodes a diagnostic as the endpoint sends it into an {@link Advisory}, and encodes an advisory back into that form. A diagnostic with a severity that fails a program does not decode.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Advisory: Schema.Codec<Advisory, typeof AdvisoryFromSent.Encoded> =
  AdvisoryFromSent;
