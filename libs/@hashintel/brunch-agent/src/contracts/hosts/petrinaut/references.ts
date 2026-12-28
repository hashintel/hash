import { netElementKinds } from "./petrinaut-tool-effects";

import type {
  DirectiveFormatter,
  DirectiveSegment,
  TriggerItem,
} from "@assistant-ui/core";

/**
 * What a reference directive in a message can name: a net element, by the
 * kinds Brunch already names them, or a HASH entity by its full `EntityId`.
 */
const referenceKinds = [...netElementKinds, "entity"] as const;

type ReferenceKind = (typeof referenceKinds)[number];

export const isReferenceKind = (type: string): type is ReferenceKind =>
  (referenceKinds as readonly string[]).includes(type);

/**
 * A reference directive in a message's text: a kind Brunch recognises, an id
 * and a label, none of them verified. A type element's id is unique only
 * within its type, so a type element names its owning type's id when the
 * directive carried one; a directive written without it leaves it absent
 * rather than guessing.
 */
export type MessageReference = {
  readonly type: ReferenceKind;
  readonly id: string;
  readonly label: string;
  readonly typeId?: string;
};

/** The host's submission-context key for a message's reference directives. */
export const referencesContextKey = "references";

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isMessageReference = (value: unknown): value is MessageReference => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const { type, id, label, typeId } = value as Record<string, unknown>;
  return (
    typeof type === "string" &&
    isReferenceKind(type) &&
    isNonEmptyString(id) &&
    isNonEmptyString(label) &&
    (typeId === undefined ||
      (type === "typeElement" && isNonEmptyString(typeId)))
  );
};

/**
 * Read a message's references from untrusted submission context. A
 * submission without them, or with an invalid list, names none.
 */
export const parseReferences = (value: unknown): readonly MessageReference[] =>
  Array.isArray(value) && value.every(isMessageReference)
    ? value.map(({ type, id, label, typeId }) => ({
        type,
        id,
        label,
        ...(typeId === undefined ? {} : { typeId }),
      }))
    : [];

/**
 * The longest label a directive carries. assistant-ui's directive syntax
 * reads at most this many characters of a label, and leaves a longer one as
 * plain text.
 */
export const directiveLabelMaxLength = 1024;

/** An ASCII control character, line breaks and tabs included. */
const isControlCode = (code: number) => code <= 0x1f;

/** `text` with each run of control characters made one space. */
const withControlRunsAsSpaces = (text: string): string => {
  let result = "";
  let inRun = false;
  for (let index = 0; index < text.length; index++) {
    if (isControlCode(text.charCodeAt(index))) {
      if (!inRun) result += " ";
      inRun = true;
    } else {
      result += text[index];
      inRun = false;
    }
  }
  return result;
};

const hasControlCharacter = (text: string): boolean => {
  for (let index = 0; index < text.length; index++) {
    if (isControlCode(text.charCodeAt(index))) return true;
  }
  return false;
};

/**
 * A label a directive can carry whole: control characters and line breaks
 * become single spaces, and a label longer than a directive reads is cut,
 * never inside a surrogate pair, and ends with an ellipsis.
 */
export const boundDirectiveLabel = (label: string): string => {
  const normalized = withControlRunsAsSpaces(label);
  if (normalized.length <= directiveLabelMaxLength) return normalized;
  const lastKept = normalized.charCodeAt(directiveLabelMaxLength - 2);
  const cut =
    lastKept >= 0xd800 && lastKept <= 0xdbff
      ? directiveLabelMaxLength - 2
      : directiveLabelMaxLength - 1;
  return `${normalized.slice(0, cut)}…`;
};

const qualifiedPrefix = "q:";
const unqualifiedPrefix = "u:";

/**
 * The one id a type element's directive goes by in the composer: its owning
 * type's id and its own, so same-named elements of different types stay
 * apart.
 */
export const typeElementDirectiveId = (typeId: string, id: string): string =>
  `${qualifiedPrefix}${encodeURIComponent(typeId.toWellFormed())}:${encodeURIComponent(id.toWellFormed())}`;

/**
 * The composer id of a type element whose directive names no type, escaped
 * so it never reads as a qualified one.
 */
const unqualifiedTypeElementDirectiveId = (id: string): string =>
  id.startsWith(qualifiedPrefix) || id.startsWith(unqualifiedPrefix)
    ? `${unqualifiedPrefix}${id}`
    : id;

/** Read a type element's composer id back into its own id and type's id. */
export const decodeTypeElementDirectiveId = (
  directiveId: string,
): { readonly id: string; readonly typeId?: string } => {
  if (directiveId.startsWith(qualifiedPrefix)) {
    const parts = directiveId.slice(qualifiedPrefix.length).split(":");
    if (parts.length === 2) {
      try {
        const typeId = decodeURIComponent(parts[0]!);
        const id = decodeURIComponent(parts[1]!);
        if (typeId.length > 0 && id.length > 0) return { typeId, id };
      } catch {
        // A malformed escape is not a qualified id; read it whole below.
      }
    }
  }
  if (directiveId.startsWith(unqualifiedPrefix))
    return { id: directiveId.slice(unqualifiedPrefix.length) };
  return { id: directiveId };
};

const spaceOrBrace = /[\s}]/;

const isPlainValue = (value: string) =>
  value.length <= directiveLabelMaxLength &&
  !spaceOrBrace.test(value) &&
  !hasControlCharacter(value);

/** A JSON string's body: one character or escape, each read in one step. */
const quotedCharacter = String.raw`(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))`;
/** A quoted label, bounded as a directive's label is. */
const quotedLabelValue = String.raw`"${quotedCharacter}{1,1024}"`;
/** A quoted id or type id, of any length: an id is never cut. */
const quotedIdValue = String.raw`"${quotedCharacter}+"`;
const directivePattern = new RegExp(
  String.raw`:([\w-]{1,64})(?:\[([^\[\]\n]{1,1024})\](?:\{name=([^}\s]{1,1024})(?: type=([^}\s]{1,1024}))?\}|\{name=([^}\n]{1,1024})\})?|\{label=(${quotedLabelValue})(?: name=(${quotedIdValue}))?(?: type=(${quotedIdValue}))?\})`,
  "gu",
);

type DirectiveMatch = {
  readonly type: string;
  readonly label: string;
  readonly id: string;
  readonly typeId: string | undefined;
};

const readMatch = (match: RegExpExecArray): DirectiveMatch => {
  const type = match[1]!;
  if (match[6] !== undefined) {
    const label = JSON.parse(match[6]) as string;
    return {
      type,
      label,
      id: match[7] === undefined ? label : (JSON.parse(match[7]) as string),
      typeId:
        match[8] === undefined ? undefined : (JSON.parse(match[8]) as string),
    };
  }
  const label = match[2]!;
  return { type, label, id: match[3] ?? match[5] ?? label, typeId: match[4] };
};

/** `value` as a JSON string that holds no `]`. */
const quoteDirectiveValue = (value: string): string =>
  JSON.stringify(value).replaceAll("]", "\\u005d");

/**
 * assistant-ui's directive syntax, `:type[label]{name=id}`, with a type
 * element's owning type as a `type=` attribute and every label bounded so the
 * directive always reads back. A label containing `[` or `]`, or an id or
 * type id containing a space or `}`, is written JSON-quoted instead:
 * `:type{label="…" name="…" type="…"}`, with each `]` in a value escaped as
 * `\u005d`. A bracketed label therefore never holds a `[`, and a quoted
 * directive never closes a `[` left open before it, so an unclosed one stays
 * text and leaves a directive after it to be read on its own.
 */
export const referenceDirectiveFormatter = {
  serialize(item: TriggerItem): string {
    const label = boundDirectiveLabel(item.label);
    const { id, typeId } =
      item.type === "typeElement"
        ? decodeTypeElementDirectiveId(item.id)
        : { id: item.id, typeId: undefined };
    if (
      label.length > 0 &&
      !label.includes("[") &&
      !label.includes("]") &&
      ((id === label && typeId === undefined) ||
        (isPlainValue(id) && (typeId === undefined || isPlainValue(typeId))))
    ) {
      if (typeId !== undefined)
        return `:${item.type}[${label}]{name=${id} type=${typeId}}`;
      return id === label
        ? `:${item.type}[${label}]`
        : `:${item.type}[${label}]{name=${id}}`;
    }
    const name =
      id !== label || typeId !== undefined
        ? ` name=${quoteDirectiveValue(id)}`
        : "";
    const type =
      typeId === undefined ? "" : ` type=${quoteDirectiveValue(typeId)}`;
    return `:${item.type}{label=${quoteDirectiveValue(label)}${name}${type}}`;
  },

  parse(text: string): DirectiveSegment[] {
    const segments: DirectiveSegment[] = [];
    let pendingText = "";
    let lastIndex = 0;

    for (const match of text.matchAll(directivePattern)) {
      pendingText += text.slice(lastIndex, match.index);
      lastIndex = match.index + match[0].length;
      const { type, label, id, typeId } = readMatch(match);
      if (typeId !== undefined && type !== "typeElement") {
        pendingText += match[0];
        continue;
      }
      if (pendingText.length > 0) {
        segments.push({ kind: "text", text: pendingText });
        pendingText = "";
      }
      segments.push({
        kind: "mention",
        type,
        label,
        id:
          type !== "typeElement"
            ? id
            : typeId !== undefined && typeId.length > 0 && id.length > 0
              ? typeElementDirectiveId(typeId, id)
              : unqualifiedTypeElementDirectiveId(id),
      });
    }

    pendingText += text.slice(lastIndex);
    if (pendingText.length > 0)
      segments.push({ kind: "text", text: pendingText });
    return segments;
  },
} satisfies DirectiveFormatter;

/**
 * A message's text as a person reads it: each reference as its label. A
 * directive of a kind Brunch does not recognise stays a directive, and text
 * without a reference stays exactly as written.
 */
export const readableReferenceText = (text: string): string => {
  const segments = referenceDirectiveFormatter.parse(text);
  if (
    !segments.some(
      (segment) => segment.kind === "mention" && isReferenceKind(segment.type),
    )
  ) {
    return text;
  }
  return segments
    .map((segment) => {
      if (segment.kind === "text") return segment.text;
      return isReferenceKind(segment.type)
        ? segment.label
        : referenceDirectiveFormatter.serialize(segment);
    })
    .join("");
};

/**
 * The reference directives in a message's text, read with Brunch's directive
 * formatter, in the order they first appear. A directive of a kind Brunch
 * does not recognise stays text. A repeat of the same reference is listed
 * once; references that share only a label (or a type element's id, under
 * different types) stay apart. The formatter reads a directive without
 * `{name=…}` as one whose id is its label, and reads a directive however it
 * came to be in the text: typed by hand or written by the composer's trigger.
 */
export const messageReferences = (
  text: string,
): readonly MessageReference[] => {
  const references: MessageReference[] = [];
  const seen = new Set<string>();
  for (const segment of referenceDirectiveFormatter.parse(text)) {
    if (segment.kind !== "mention" || !isReferenceKind(segment.type)) continue;
    let reference: MessageReference;
    if (segment.type === "typeElement") {
      const { id, typeId } = decodeTypeElementDirectiveId(segment.id);
      reference = {
        type: "typeElement",
        id,
        label: segment.label,
        ...(typeId === undefined ? {} : { typeId }),
      };
    } else {
      reference = { type: segment.type, id: segment.id, label: segment.label };
    }
    const key = JSON.stringify([
      reference.type,
      reference.id,
      reference.typeId ?? null,
      reference.label,
    ]);
    if (!seen.has(key)) {
      seen.add(key);
      references.push(reference);
    }
  }
  return references;
};
