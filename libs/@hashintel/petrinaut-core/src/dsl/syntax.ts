/**
 * The words of the net DSL and the tree a text parses to. Every node says
 * where it stands in the text, so a diagnostic and a completion can point at
 * it.
 */
import {
  entityNameKindLabel,
  type EntityNameKind,
} from "../validation/entity-name";

/** A stretch of the text: the offset it starts at and the offset it ends before. */
export type Span = { from: number; to: number };

/** What is wrong in a stretch of the text, in words for who writes it. */
export type DslDiagnostic = Span & { message: string };

/** A diagnostic at `span`, which it keeps as it is: a host widens one that marks a point. */
export const diagnosticAt = (
  { from, to }: Span,
  message: string,
): DslDiagnostic => ({ from, to, message });

/** The file extension of a net written in the DSL. */
export const dslFileExtension = ".petrinaut";

/** The keywords that open a declaration, in the order a text reads best. */
export const dslDeclarationKinds = [
  "net",
  "type",
  "parameter",
  "dynamics",
  "place",
  "transition",
  "metric",
  "constraint",
  "scenario",
] as const;

export type DslDeclarationKind = (typeof dslDeclarationKinds)[number];

/** How a property writes its value. */
export type DslValueForm =
  | "text"
  | "number"
  | "words"
  | "color"
  | "code"
  | "codeOrNumber";

/**
 * The properties of each declaration, with the form of the value each
 * takes. A property is written `key: value`, and a function body can follow
 * its key with no colon, as `guard { return true; }`. A token type writes
 * its properties in square brackets on its line, as `[color: #3b82f6]`,
 * because its block holds its dimensions. Every other declaration writes
 * them in its block. The parser, the completion and the highlighting all
 * read this table.
 */
export const dslProperties = {
  net: { description: "text" },
  type: { color: "color", title: "text", description: "text" },
  parameter: { title: "text" },
  dynamics: { arity: "number", derivative: "code", title: "text" },
  place: {
    dynamics: "words",
    capacity: "number",
    title: "text",
    description: "text",
  },
  transition: {
    rate: "codeOrNumber",
    guard: "code",
    kernel: "code",
    title: "text",
    description: "text",
  },
  metric: { title: "text", description: "text" },
  constraint: { title: "text", description: "text" },
  scenario: { title: "text", description: "text" },
} as const satisfies Record<DslDeclarationKind, Record<string, DslValueForm>>;

/** A key that is a property of some declaration. */
export type DslPropertyKey = {
  [Kind in DslDeclarationKind]: keyof (typeof dslProperties)[Kind];
}[DslDeclarationKind];

/** The properties a declaration of `kind` takes, in the order a message lists them. */
export const propertyKeysOf = (kind: DslDeclarationKind): DslPropertyKey[] =>
  Object.keys(dslProperties[kind]) as DslPropertyKey[];

/** The form of the value `key` takes in a declaration of `kind`. Undefined where `key` is no property of it. */
export const propertyFormOf = (
  kind: DslDeclarationKind,
  key: string,
): DslValueForm | undefined => {
  const forms: Readonly<Record<string, DslValueForm>> = dslProperties[kind];
  return Object.hasOwn(forms, key) ? forms[key] : undefined;
};

/** The kind of name each declaration takes. The `net` line takes a title and no name. */
export const dslEntityKinds: Record<
  Exclude<DslDeclarationKind, "net">,
  EntityNameKind
> = {
  type: "type",
  parameter: "parameter",
  dynamics: "differentialEquation",
  place: "place",
  transition: "transition",
  metric: "metric",
  constraint: "constraint",
  scenario: "scenario",
};

/** What a declaration of `kind` is called in a message. */
export const labelOf = (kind: DslDeclarationKind): string =>
  kind === "net" ? "net" : entityNameKindLabel(dslEntityKinds[kind]);

/** The words before an input place that say how the transition reads it. */
export const dslArcModes = ["read", "inhibit"] as const;

/** The types a dimension of a token type takes. */
export const dslDimensionTypes = [
  "Real",
  "Integer",
  "Boolean",
  "Uuid",
  "String",
] as const;

export type DslDimensionType = (typeof dslDimensionTypes)[number];

/** The types a parameter takes. */
export const dslParameterTypes = [
  "Real",
  "Integer",
  "Boolean",
] as const satisfies readonly DslDimensionType[];

export type DslWord = Span & { kind: "word"; text: string };
export type DslText = Span & { kind: "text"; value: string };
/** `text` is the number as it is written. */
export type DslNumber = Span & { kind: "number"; value: number; text: string };
export type DslBoolean = Span & { kind: "boolean"; value: boolean };
/** A colour as it is written: `#` and what follows it. */
export type DslColor = Span & { kind: "color"; text: string };

/** A TypeScript function body between braces. */
export type DslCode = Span & {
  kind: "code";
  /** The body as the model keeps it: its lines of code without the indentation of its block. */
  code: string;
  /** The text between the braces, as it is written. */
  raw: Span;
};

/** One token of a scenario, as `{ wait: 0, urgent: false }`. */
export type DslRow = Span & {
  fields: { key: DslWord; value: DslNumber | DslBoolean | DslText }[];
};

/** The tokens a scenario puts in a place with a token type. */
export type DslRows = Span & { kind: "rows"; rows: DslRow[] };

/** Names separated by commas, as `Motion, Gravity`. */
export type DslWords = Span & { kind: "words"; words: DslWord[] };

export type DslValue = DslText | DslNumber | DslWords | DslColor | DslCode;

export type DslProperty = Span & {
  key: DslWord;
  /** Null where the value is missing or is not of the form the key takes. */
  value: DslValue | null;
};

/** One place of the arcs of a transition, with its weight and how an input reads it. */
export type DslArcTerm = Span & {
  place: DslWord;
  weight: DslNumber | null;
  mode: DslWord | null;
};

/**
 * The arcs of a transition, after the colon of its line: `Inputs -> Outputs`.
 * A side written `()` has no place.
 */
export type DslArcs = Span & {
  inputs: DslArcTerm[];
  outputs: DslArcTerm[];
  /** Null where the arrow is missing. */
  arrow: Span | null;
};

/** One value a token of a type carries, as `age: Real`. */
export type DslDimension = Span & { name: DslWord; type: DslWord | null };

/** What a scenario sets: the tokens of a place, or the value of a parameter. */
export type DslAssignment = Span & {
  target: DslWord;
  value: DslNumber | DslBoolean | DslRows | null;
};

/** The expression of a metric or of a constraint, as it is written. */
export type DslExpression = Span & { text: string };

type DeclarationBase<Kind extends DslDeclarationKind> = Span & {
  kind: Kind;
  keyword: DslWord;
  /** The name. Null where it is missing, and for the `net` line. */
  name: DslWord | null;
  /** From `{` to past `}`. Null where the declaration has no block. */
  block: (Span & { closed: boolean }) | null;
  properties: DslProperty[];
};

export type DslNetDeclaration = DeclarationBase<"net"> & {
  title: DslText | null;
};

export type DslTypeDeclaration = DeclarationBase<"type"> & {
  /** What each of its tokens carries, written in its block. */
  dimensions: DslDimension[];
  /** From `[` to past `]`. Null for a type that sets no property. */
  brackets: (Span & { closed: boolean }) | null;
};

export type DslParameterDeclaration = DeclarationBase<"parameter"> & {
  /** The type after the colon of its line. Null where the value says it. */
  type: DslWord | null;
  value: DslNumber | DslBoolean | null;
};

/** A differential equation over the tokens of a type. */
export type DslDynamicsDeclaration = DeclarationBase<"dynamics"> & {
  /** The token type after the colon of its line. Null where it is missing. */
  type: DslWord | null;
};

export type DslPlaceDeclaration = DeclarationBase<"place"> & {
  /** The token type after the colon of its line. Null for a place with none. */
  type: DslWord | null;
};

export type DslTransitionDeclaration = DeclarationBase<"transition"> & {
  /** Null where the line has no colon: a transition with no arc. */
  arcs: DslArcs | null;
};

type ExpressionDeclaration<Kind extends "metric" | "constraint"> =
  DeclarationBase<Kind> & {
    /** Where the expression starts: past `=`. Null where `=` is missing. */
    expressionFrom: number | null;
    /** From `{` to past `}`, for an expression written between braces. */
    braces: (Span & { closed: boolean }) | null;
    expression: DslExpression | null;
  };

export type DslExpressionDeclaration =
  | ExpressionDeclaration<"metric">
  | ExpressionDeclaration<"constraint">;

export type DslScenarioDeclaration = DeclarationBase<"scenario"> & {
  assignments: DslAssignment[];
};

export type DslDeclaration =
  | DslNetDeclaration
  | DslTypeDeclaration
  | DslParameterDeclaration
  | DslDynamicsDeclaration
  | DslPlaceDeclaration
  | DslTransitionDeclaration
  | DslExpressionDeclaration
  | DslScenarioDeclaration;

/** A text as a list of declarations, in the order they are written. */
export type DslDocument = {
  declarations: DslDeclaration[];
  /** The first `net` line. Null where the text has none. */
  net: DslNetDeclaration | null;
};

/** Whether `word` is a keyword that opens a declaration. */
export const isDeclarationKind = (word: string): word is DslDeclarationKind =>
  (dslDeclarationKinds as readonly string[]).includes(word);

/** The property `key` of a declaration, the first one where it is set twice. */
export const propertyOf = (
  declaration: DslDeclaration,
  key: string,
): DslProperty | undefined =>
  declaration.properties.find((property) => property.key.text === key);

/** `lines` without the indentation they share and without the spaces that end them. */
export const outdent = (lines: readonly string[]): string[] => {
  let indentation = Infinity;
  for (const line of lines) {
    if (line.trim() !== "") {
      indentation = Math.min(indentation, line.search(/[^ \t]/u));
    }
  }
  return lines.map((line) =>
    line.slice(Math.min(indentation, line.length)).trimEnd(),
  );
};

/** `a`, `b` and `c`, each as code. */
export const listWords = (words: readonly string[]): string => {
  const quoted = words.map((word) => `\`${word}\``);
  return quoted.length <= 1
    ? (quoted[0] ?? "")
    : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)!}`;
};

/** The most words a list names before it counts the rest. */
const maxListedWords = 5;

/**
 * `a`, `b` and `c`, each as code, where the words are few. A longer list
 * names its first words and counts the rest as `rest`: `a`, `b` and 7 more
 * dimensions. A message is then no longer for a long list than for a short one.
 */
export const listSomeWords = (
  words: readonly string[],
  rest: string,
): string => {
  if (words.length <= maxListedWords) {
    return listWords(words);
  }
  const named = words
    .slice(0, maxListedWords)
    .map((word) => `\`${word}\``)
    .join(", ");
  return `${named} and ${words.length - maxListedWords} more ${rest}`;
};
