/**
 * The net DSL as a Monaco language, as plain data: a Monarch grammar and a
 * language configuration. Core does not load Monaco. A host hands both to
 * `monaco.languages`, with the TypeScript language registered for the
 * function bodies.
 *
 * Every token name is one Monaco's stock themes colour (`keyword`, `key`,
 * `type`, `variable`, `string`, `number`, `comment`), so a host defines no
 * theme rule for the language.
 *
 * A colour is `number.hex`. The swatch beside it is Monaco's own: its
 * editor marks every `#rrggbb` of a text.
 */
import {
  dslArcModes,
  dslCodeProperties,
  dslDeclarationKinds,
  dslDimensionTypes,
  dslFileExtension,
  dslProperties,
} from "./syntax";

/** The id the language is registered under. */
export const dslLanguageId = "petrinaut";

export const dslLanguageExtensions = [dslFileExtension] as const;

type MonarchAction =
  | string
  | {
      token?: string;
      next?: string;
      switchTo?: string;
      nextEmbedded?: string;
      cases?: Record<string, MonarchAction>;
    };

type MonarchRule =
  | [RegExp, MonarchAction | MonarchAction[]]
  | [RegExp, MonarchAction, string]
  | { include: string };

/** The shape of `monaco.languages.IMonarchLanguage` this grammar uses. */
export type DslMonarchLanguage = {
  defaultToken: string;
  tokenPostfix: string;
  tokenizer: Record<string, MonarchRule[]>;
};

const words = (list: readonly string[]): string => list.join("|");

const propertyKeys = [
  ...new Set(Object.values(dslProperties).flatMap((keys) => Object.keys(keys))),
];

const codeKeys = words(dslCodeProperties);

const declarationKeywords = words(dslDeclarationKinds);

const identifier = "[A-Za-z_][A-Za-z0-9_]*";

/** At the start of a line: what is left of the line above is over. */
const endsWithItsLine: MonarchRule = [/^/u, { token: "", next: "@popall" }];

/**
 * A line that opens a declaration, where a bracket or a brace above was
 * left open: the text is the DSL again. A keyword before a colon is a name.
 */
const endsAtDeclaration: MonarchRule = [
  new RegExp(`^(?=\\s*(?:${declarationKeywords})\\s+[A-Za-z_"])`, "u"),
  { token: "", next: "@popall" },
];

const comment: MonarchRule = [/\/\/.*$/u, "comment"];

/**
 * Inside a parenthesis an expression goes on past its line. As in the
 * parser, a blank line or a line that opens a declaration ends it, so a
 * parenthesis left open does not colour the rest of the text.
 */
const endsOpenExpression: MonarchRule[] = [
  [
    new RegExp(`^(?=\\s*(?:${declarationKeywords})\\b)`, "u"),
    { token: "", next: "@popall" },
  ],
  [/^\s*$/u, { token: "white", next: "@popall" }],
];

/** The tokens of the expression language. */
const expressionTokens: MonarchRule[] = [
  [/\s+/u, "white"],
  [/"[^"]*"?/u, "string.name"],
  [/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u, "number"],
  [/\b(?:and|or|not)\b/u, "keyword.operator"],
  [/\b(?:true|false)\b/u, "keyword.constant"],
  [/[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/u, "variable.predefined.function"],
  [/\.[a-z_][a-z0-9_]*/u, "variable.attribute"],
  [/[A-Z][A-Za-z0-9]*/u, "type.identifier"],
  [/[a-z_][A-Za-z0-9_]*/u, "variable"],
  [/<=|>=|==|!=|&&|\|\||[-+*/^<>=!]/u, "operator"],
  [/[,.]/u, "delimiter"],
];

export const dslMonarchLanguage: DslMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".petrinaut",
  tokenizer: {
    root: [
      comment,
      // A function body that ends on a later line, at a brace as indented
      // as its key. A colon can stand between the key and the brace.
      [
        new RegExp(`^(\\s*)(${codeKeys})(\\s*:?\\s*)(\\{)(?=\\s*$)`, "u"),
        [
          "white",
          "key.property",
          "delimiter",
          {
            token: "delimiter.bracket",
            next: "@codeBlock.$1",
            nextEmbedded: "typescript",
          },
        ],
      ],
      // A function body on one line: it ends at the last brace of the line.
      [
        new RegExp(`\\b(${codeKeys})(\\s*:?\\s*)(\\{)(?=.*\\}\\s*$)`, "u"),
        [
          "key.property",
          "delimiter",
          {
            token: "delimiter.bracket",
            next: "@codeLine",
            nextEmbedded: "typescript",
          },
        ],
      ],
      [
        /\b(metric|constraint)\b/u,
        { token: "keyword.declaration", next: "@expressionHead" },
      ],
      // A token type: its brackets and its block read in states of their own.
      [
        new RegExp(`\\b(type)(\\s+)(${identifier})`, "u"),
        [
          "keyword.declaration",
          "white",
          { token: "type.identifier", next: "@typeHead" },
        ],
      ],
      // The name of a declaration, whatever property or keyword it is called
      // like: `parameter rate: Real = 1`.
      [
        new RegExp(`\\b(parameter)(\\s+)(${identifier})`, "u"),
        ["keyword.declaration", "white", "variable"],
      ],
      [
        new RegExp(
          `\\b(dynamics|place|transition|scenario)(\\s+)(${identifier})`,
          "u",
        ),
        ["keyword.declaration", "white", "type.identifier"],
      ],
      // A property is a key before a colon: `dynamics: Motion` in a place.
      [
        new RegExp(`\\b(?:${words(propertyKeys)})\\b(?=\\s*:)`, "u"),
        "key.property",
      ],
      [
        new RegExp(`\\b(?:${declarationKeywords})\\b`, "u"),
        "keyword.declaration",
      ],
      [new RegExp(`\\b(?:${words(dslArcModes)})\\b`, "u"), "keyword.flow.mode"],
      [new RegExp(`\\b(?:${words(dslDimensionTypes)})\\b`, "u"), "type"],
      [/\b(?:true|false)\b/u, "keyword.constant"],
      [/"(?:[^"\\]|\\.)*"?/u, "string"],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u, "number"],
      [/->/u, "keyword.flow.arrow"],
      [/[{}]/u, "delimiter.bracket"],
      // The tokens a scenario puts in a place.
      [/\[/u, "delimiter.square", "@rows"],
      [/[()\]]/u, "delimiter.parenthesis"],
      [/[A-Z][A-Za-z0-9]*/u, "type.identifier"],
      [/[a-z_][A-Za-z0-9_]*/u, "variable"],
      [/[,:=]/u, "delimiter"],
      [/\s+/u, "white"],
    ],
    // After the name of a token type: its brackets, then its block, which
    // opens on this line or on the next one.
    typeHead: [
      [/^(?!\s*\{)/u, { token: "", next: "@pop" }],
      [/\s+/u, "white"],
      comment,
      [/\[/u, "delimiter.square", "@brackets"],
      [/\{/u, { token: "delimiter.bracket", switchTo: "@typeBody" }],
      [/./u, { token: "@rematch", next: "@pop" }],
    ],
    // The block of a token type: a name before a colon is a dimension,
    // whatever property it is called like, as in `name: String`.
    typeBody: [
      endsAtDeclaration,
      comment,
      [/\}/u, "delimiter.bracket", "@pop"],
      [new RegExp(`\\b(?:${words(dslDimensionTypes)})\\b`, "u"), "type"],
      [/[A-Z][A-Za-z0-9]*/u, "type.identifier"],
      [/[a-z_][A-Za-z0-9_]*/u, "variable"],
      [/[,:]/u, "delimiter"],
      [/\s+/u, "white"],
      [/./u, ""],
    ],
    // The tokens of a place, `[{ dimension: value }, …]`: a name is a
    // dimension here too.
    rows: [
      endsAtDeclaration,
      comment,
      [/\]/u, "delimiter.square", "@pop"],
      [/\b(?:true|false)\b/u, "keyword.constant"],
      [/"(?:[^"\\]|\\.)*"?/u, "string"],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u, "number"],
      [/[{}]/u, "delimiter.bracket"],
      [/[A-Za-z_][A-Za-z0-9_]*/u, "variable"],
      [/[,:]/u, "delimiter"],
      [/\s+/u, "white"],
      [/./u, ""],
    ],
    // The properties of a token type: `[key: value, …]`. As in the parser,
    // the brackets close on their line.
    brackets: [
      endsWithItsLine,
      [/\/\/.*$/u, "comment", "@popall"],
      [/\]/u, "delimiter.square", "@pop"],
      [/\{/u, { token: "@rematch", next: "@pop" }],
      [
        new RegExp(
          `\\b(?:${words(Object.keys(dslProperties.type))})\\b(?=\\s*:)`,
          "u",
        ),
        "key.property",
      ],
      [/#[0-9A-Za-z]*/u, "number.hex"],
      [/"(?:[^"\\]|\\.)*"?/u, "string"],
      [/[,:]/u, "delimiter"],
      [/\s+/u, "white"],
      [/[A-Za-z_][A-Za-z0-9_]*/u, "variable"],
      [/./u, ""],
    ],
    codeBlock: [
      [
        /^(\s*)\}/u,
        {
          cases: {
            "$1==$S2": {
              token: "delimiter.bracket",
              next: "@pop",
              nextEmbedded: "@pop",
            },
            "@default": "",
          },
        },
      ],
      // A declaration at the very start of a line: the body above closed at
      // a brace indented otherwise, and the text is the DSL again.
      [
        new RegExp(`^(?=(?:${declarationKeywords})\\b)`, "u"),
        { token: "", next: "@popall", nextEmbedded: "@pop" },
      ],
      [/.+/u, ""],
    ],
    codeLine: [
      [
        /\}(?=\s*$)/u,
        { token: "delimiter.bracket", next: "@pop", nextEmbedded: "@pop" },
      ],
    ],
    // Between `metric` and `=`: the name.
    expressionHead: [
      endsWithItsLine,
      [/\s+/u, "white"],
      [/[A-Za-z_][A-Za-z0-9_]*/u, "type.identifier"],
      [
        /(=)(\s*)(\{)/u,
        [
          "delimiter",
          "white",
          { token: "delimiter.bracket", switchTo: "@expressionBlock" },
        ],
      ],
      [/=/u, { token: "delimiter", switchTo: "@expression" }],
      [/./u, { token: "@rematch", next: "@popall" }],
    ],
    // Between braces: the expression goes on to the closing one.
    expressionBlock: [
      endsAtDeclaration,
      comment,
      [/\}/u, "delimiter.bracket", "@pop"],
      [/[()]/u, "delimiter.parenthesis"],
      ...expressionTokens,
    ],
    // Outside a parenthesis: the expression ends with its line.
    expression: [
      endsWithItsLine,
      [/\/\/.*$/u, "comment", "@popall"],
      [/\{/u, { token: "@rematch", next: "@popall" }],
      [/\(/u, "delimiter.parenthesis", "@expressionGroup"],
      ...expressionTokens,
    ],
    // Inside the first parenthesis: the expression goes on past the line.
    expressionGroup: [
      ...endsOpenExpression,
      [/\/\/.*$/u, "comment"],
      [/\(/u, "delimiter.parenthesis", "@expressionNested"],
      [/\)/u, "delimiter.parenthesis", "@pop"],
      ...expressionTokens,
    ],
    expressionNested: [
      ...endsOpenExpression,
      [/\/\/.*$/u, "comment"],
      [/\(/u, "delimiter.parenthesis", "@push"],
      [/\)/u, "delimiter.parenthesis", "@pop"],
      ...expressionTokens,
    ],
  },
};

/** The shape of `monaco.languages.LanguageConfiguration` the DSL uses. */
export const dslLanguageConfiguration = {
  comments: { lineComment: "//" },
  brackets: [
    ["{", "}"],
    ["(", ")"],
    ["[", "]"],
  ] as [string, string][],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "(", close: ")" },
    { open: "[", close: "]" },
    { open: '"', close: '"' },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "(", close: ")" },
    { open: "[", close: "]" },
    { open: '"', close: '"' },
  ],
  indentationRules: {
    increaseIndentPattern: /\{\s*$/u,
    decreaseIndentPattern: /^\s*\}/u,
  },
};
