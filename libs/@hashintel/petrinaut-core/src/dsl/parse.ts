/**
 * The parser of the net DSL. It reads a text to the end whatever it holds:
 * a line it cannot read gets a diagnostic and the next one is read, so the
 * tree stays usable for completion while the text is being typed.
 */
import {
  diagnosticAt,
  dslArcModes,
  dslDeclarationKinds,
  isDeclarationKind,
  labelOf,
  listWords,
  propertyFormOf,
  propertyKeysOf,
  type DslArcs,
  type DslArcTerm,
  type DslAssignment,
  type DslBoolean,
  type DslCode,
  type DslDeclaration,
  type DslDeclarationKind,
  type DslDiagnostic,
  type DslDocument,
  type DslDynamicsDeclaration,
  type DslExpression,
  type DslExpressionDeclaration,
  type DslNetDeclaration,
  type DslNumber,
  type DslParameterDeclaration,
  type DslPlaceDeclaration,
  type DslRow,
  type DslRows,
  type DslScenarioDeclaration,
  type DslText,
  type DslTransitionDeclaration,
  type DslTypeDeclaration,
  type DslValue,
  type DslValueForm,
  type DslWord,
  type DslWords,
  type Span,
} from "./syntax";

/** What a word, a number, a colour and a side with no place look like, each matched at the caret. */
const patterns = {
  word: /[A-Za-z_][A-Za-z0-9_]*/y,
  number: /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y,
  color: /#[0-9a-fA-F]{6}(?![0-9A-Za-z])/y,
  noPlace: /\([ \t\r]*\)/y,
};

/** A line of a function body, and whether it starts inside the text of a template literal. */
type BodyLine = { content: string; startsInTemplate: boolean };

/**
 * A function body as the model keeps it: its lines of code without the
 * indentation they share and without the spaces that end them. `body` is
 * where the body stands in `text`. `templateBreaks` holds the offset of each
 * line end inside the text of a template literal, where a line is part of
 * what the template says: the line after such an end keeps its indentation,
 * which is not counted as shared, and the line before it keeps the spaces
 * that end it. `\r\n` becomes `\n` everywhere, as TypeScript reads it in a
 * template.
 */
const dedent = (
  text: string,
  body: Span,
  templateBreaks: ReadonlySet<number>,
): string => {
  const lines: BodyLine[] = [];
  let lineStart = body.from;
  for (const line of text.slice(body.from, body.to).split("\n")) {
    const lineEnd = lineStart + line.length;
    lines.push({
      // In a template TypeScript reads `\r\n` as one line end, and each
      // `\r` before it as one more.
      content: templateBreaks.has(lineEnd)
        ? line.replace(/\r+$/u, (ends) => "\n".repeat(ends.length - 1))
        : line.trimEnd(),
      startsInTemplate: templateBreaks.has(lineStart - 1),
    });
    lineStart = lineEnd + 1;
  }
  const isWritten = ({ content }: BodyLine): boolean => content.trim() !== "";
  const written = lines.slice(
    lines.findIndex(isWritten),
    lines.findLastIndex(isWritten) + 1,
  );
  let indentation = Infinity;
  for (const line of written) {
    if (!line.startsInTemplate && isWritten(line)) {
      indentation = Math.min(indentation, line.content.search(/[^ \t]/u));
    }
  }
  return written
    .map(({ content, startsInTemplate }) =>
      startsInTemplate
        ? content
        : content.slice(Math.min(indentation, content.length)),
    )
    .join("\n");
};

const valueFormHints: Record<DslValueForm, string> = {
  text: 'a text in double quotes, as in "…"',
  number: "a number",
  words: "one or more names separated by commas, as in `Motion, Gravity`",
  color: "a color written `#rrggbb`, as in `#3b82f6`",
  code: "a function body between braces, as in { return true; }",
  codeOrNumber:
    "a number, or a function body between braces, as in { return 1; }",
};

/** The tree of a text, with what in the text could not be read. */
export type DslParseResult = {
  document: DslDocument;
  diagnostics: DslDiagnostic[];
};

/** The tree of `text`, with what in it could not be read. */
export const parseDsl = (text: string): DslParseResult => {
  let position = 0;
  const diagnostics: DslDiagnostic[] = [];
  const declarations: DslDeclaration[] = [];

  /** Reports `message` at `span`. */
  const error = (span: Span, message: string): void => {
    diagnostics.push(diagnosticAt(span, message));
  };

  /** Whether the caret is past the last character of the text. */
  const atEnd = (): boolean => position >= text.length;

  /** Past the spaces of the line, never past its end. */
  const skipInline = (): void => {
    while (
      text[position] === " " ||
      text[position] === "\t" ||
      text[position] === "\r"
    ) {
      position += 1;
    }
  };

  /** To the end of the line, the caret on a comment. */
  const skipComment = (): void => {
    const end = text.indexOf("\n", position);
    position = end === -1 ? text.length : end;
  };

  /** Past spaces, line ends and comments. */
  const skipTrivia = (): void => {
    for (;;) {
      const character = text[position];
      if (
        character === " " ||
        character === "\t" ||
        character === "\r" ||
        character === "\n"
      ) {
        position += 1;
      } else if (text.startsWith("//", position)) {
        skipComment();
      } else {
        return;
      }
    }
  };

  /** Whether the line that starts at `lineStart` is blank or starts with a keyword of a declaration. */
  const startsDeclarationOrBlank = (lineStart: number): boolean => {
    const end = text.indexOf("\n", lineStart);
    const line = text.slice(lineStart, end === -1 ? text.length : end).trim();
    const word = /^[A-Za-z0-9_]*/u.exec(line)?.[0] ?? "";
    return line === "" || isDeclarationKind(word);
  };

  /**
   * Whether the line that starts at `lineStart` opens a declaration: a
   * keyword and, after a space, a name or a title. A keyword is the name of
   * no declaration, so a line of an expression starts with one only as an
   * attribute, where the line above ends with its dot.
   */
  const startsDeclaration = (lineStart: number): boolean => {
    const end = text.indexOf("\n", lineStart);
    const line = text.slice(lineStart, end === -1 ? text.length : end);
    const keyword = /^[ \t]*([a-z]+)[ \t]+[A-Za-z_"]/u.exec(line)?.[1];
    return keyword !== undefined && isDeclarationKind(keyword);
  };

  /**
   * The line the caret was last asked about: where it starts and ends, where
   * its indentation ends, and whether it opens a declaration, once asked.
   */
  let caretLine:
    | { start: number; end: number; indentEnd: number; declares?: boolean }
    | undefined;

  /**
   * Whether the caret is the first thing on its line, and that line opens a
   * declaration. A line is read once however often it is asked about, so a
   * long line of many entries is read in time that grows with its length.
   */
  const atDeclaration = (): boolean => {
    if (
      caretLine === undefined ||
      position < caretLine.start ||
      position > caretLine.end
    ) {
      const start = text.lastIndexOf("\n", position - 1) + 1;
      const newline = text.indexOf("\n", start);
      const end = newline === -1 ? text.length : newline;
      const indent = text.slice(start, end).search(/\S/u);
      caretLine = {
        start,
        end,
        indentEnd: indent === -1 ? end : start + indent,
      };
    }
    if (position > caretLine.indentEnd) {
      return false;
    }
    caretLine.declares ??= startsDeclaration(caretLine.start);
    return caretLine.declares;
  };

  /** What the pattern of `kind` matches at the caret, which goes past it. Null where it matches nothing. */
  const read = <Kind extends keyof typeof patterns>(
    kind: Kind,
  ): (Span & { kind: Kind; text: string }) | null => {
    const pattern = patterns[kind];
    pattern.lastIndex = position;
    const match = pattern.exec(text);
    if (!match) {
      return null;
    }
    const from = position;
    position += match[0].length;
    return { kind, from, to: position, text: match[0] };
  };

  /** A name or a keyword at the caret. */
  const readWord = (): DslWord | null => read("word");

  /** The word at the caret, which stays where it is. */
  const peekWord = (): DslWord | null => {
    const start = position;
    const word = readWord();
    position = start;
    return word;
  };

  /**
   * A number at the caret, with its value and as it is written. One whose
   * value is not finite, as `1e309`, is reported.
   */
  const readNumber = (): DslNumber | null => {
    const number = read("number");
    if (number === null) {
      return null;
    }
    const value = Number(number.text);
    if (!Number.isFinite(value)) {
      error(
        number,
        "A number goes from about -1.8e308 to 1.8e308, and this one is outside.",
      );
    }
    return { ...number, value };
  };

  /**
   * A text in double quotes, the caret on the opening one. It ends with its
   * line at the latest. A backslash gives the character after it, and a
   * line end for `n`.
   */
  const readText = (): DslText | null => {
    if (text[position] !== '"') {
      return null;
    }
    const from = position;
    let value = "";
    position += 1;
    for (;;) {
      const escapes = text[position] === "\\";
      position += escapes ? 1 : 0;
      const character = text[position];
      if (character === undefined || character === "\n") {
        error({ from, to: position }, 'This text is not closed: add `"`.');
        break;
      }
      position += 1;
      if (character === '"' && !escapes) {
        break;
      }
      value += escapes && character === "n" ? "\n" : character;
    }
    return { kind: "text", from, to: position, value };
  };

  /** `true` or `false` at the caret. */
  const readBoolean = (): DslBoolean | null => {
    const word = peekWord();
    if (word?.text !== "true" && word?.text !== "false") {
      return null;
    }
    position = word.to;
    return {
      kind: "boolean",
      from: word.from,
      to: word.to,
      value: word.text === "true",
    };
  };

  /**
   * Past a quoted text, the caret on its opening quote. It ends with its
   * line. With `escapes`, a backslash takes the character after it, a line
   * end too, as in TypeScript.
   */
  const skipQuoted = (quote: string, escapes = true): void => {
    position += 1;
    while (!atEnd() && text[position] !== quote && text[position] !== "\n") {
      position += escapes && text[position] === "\\" ? 2 : 1;
    }
    if (text[position] === quote) {
      position += 1;
    }
    position = Math.min(position, text.length);
  };

  /**
   * To the first character of `stops` on the line, or to its comment or its
   * end. A text in double quotes is passed whole.
   */
  const skipTo = (stops: string): void => {
    while (
      !atEnd() &&
      !`${stops}\n`.includes(text[position]!) &&
      !text.startsWith("//", position)
    ) {
      if (text[position] === '"') {
        skipQuoted('"');
      } else {
        position += 1;
      }
    }
  };

  /** To the end of the line, to its comment, or to a closing brace outside a text. */
  const skipLine = (): void => skipTo("}");

  /**
   * Past TypeScript up to the brace that closes the one before the caret,
   * which it reads. Braces in a text, a template or a comment are not
   * counted. `templateBreaks` gets the offset of each line end inside the
   * text of a template, and of none inside its `${…}`, which is code again.
   * False where the text ends first.
   */
  const skipCode = (templateBreaks?: Set<number>): boolean => {
    let depth = 1;
    while (!atEnd()) {
      const character = text[position]!;
      if (character === "{") {
        depth += 1;
        position += 1;
      } else if (character === "}") {
        depth -= 1;
        position += 1;
        if (depth === 0) {
          return true;
        }
      } else if (character === '"' || character === "'") {
        skipQuoted(character);
      } else if (character === "`") {
        position += 1;
        while (!atEnd() && text[position] !== "`") {
          if (text.startsWith("${", position)) {
            position += 2;
            skipCode(templateBreaks);
          } else {
            // A backslash takes the character after it, a line end too.
            position += text[position] === "\\" ? 1 : 0;
            if (text[position] === "\n") {
              templateBreaks?.add(position);
            }
            position += 1;
          }
        }
        position += 1;
      } else if (text.startsWith("//", position)) {
        skipComment();
      } else if (text.startsWith("/*", position)) {
        const end = text.indexOf("*/", position + 2);
        position = end === -1 ? text.length : end + 2;
      } else {
        position += 1;
      }
    }
    position = text.length;
    return false;
  };

  /** A function body, the caret on its opening brace. */
  const readCode = (): DslCode => {
    const from = position;
    position += 1;
    const templateBreaks = new Set<number>();
    const closed = skipCode(templateBreaks);
    const raw = { from: from + 1, to: closed ? position - 1 : position };
    if (!closed) {
      error({ from, to: from + 1 }, "This `{` is never closed.");
    }
    return {
      kind: "code",
      from,
      to: position,
      code: dedent(text, raw, templateBreaks),
      raw,
    };
  };

  /** Names separated by commas, on one line. Null where the first is missing. */
  const readWords = (): DslWords | null => {
    const first = readWord();
    if (first === null) {
      return null;
    }
    const words = [first];
    for (;;) {
      const afterWord = position;
      skipInline();
      if (text[position] !== ",") {
        position = afterWord;
        break;
      }
      const comma = { from: position, to: position + 1 };
      position += 1;
      skipInline();
      const word = readWord();
      if (word === null) {
        error(comma, "A name is expected after this comma.");
        break;
      }
      words.push(word);
    }
    return { kind: "words", from: first.from, to: position, words };
  };

  /** A value of `form` at the caret. Null where what stands there is of another form. */
  const readValue = (form: DslValueForm): DslValue | null => {
    switch (form) {
      case "text":
        return readText();
      case "number":
        return readNumber();
      case "words":
        return readWords();
      case "color":
        return read("color");
      case "code":
        return text[position] === "{" ? readCode() : null;
      case "codeOrNumber":
        return text[position] === "{" ? readCode() : readNumber();
    }
  };

  /**
   * The value of the property `key`, the caret after the key: a colon and
   * the value of `form`, or a function body with or without the colon.
   * `recover` skips what stands where the value is missing.
   */
  const readProperty = (
    declaration: DslDeclaration,
    key: DslWord,
    form: DslValueForm,
    recover: () => void = skipLine,
  ): void => {
    if (
      declaration.properties.some((property) => property.key.text === key.text)
    ) {
      error(key, `\`${key.text}\` is already set here.`);
    }
    skipInline();
    const colon = text[position] === ":";
    if (colon) {
      position += 1;
      skipInline();
    }
    const value = readValue(form);
    if (value === null) {
      error(key, `\`${key.text}\` takes ${valueFormHints[form]}.`);
      recover();
    } else if (!colon && value.kind !== "code") {
      error(
        key,
        `\`${key.text}\` takes a colon before its value, as in \`${key.text}: …\`.`,
      );
    }
    declaration.properties.push({
      from: key.from,
      to: value?.to ?? key.to,
      key,
      value,
    });
  };

  /** Reports `word`, which is no property of `declaration`, and skips what follows it with `recover`. */
  const unknownProperty = (
    declaration: DslDeclaration,
    word: DslWord,
    recover: () => void = skipLine,
  ): void => {
    const label = labelOf(declaration.kind);
    error(
      word,
      `\`${word.text}\` is not a property of a ${label}. A ${label} takes ${listWords(propertyKeysOf(declaration.kind))}.`,
    );
    recover();
  };

  /**
   * The block of `declaration`, the caret on its opening brace. `readEntry`
   * reads one entry and leaves the caret where it is when it finds none. A
   * line that opens a declaration ends a block left open, unless its keyword
   * is a property of the block.
   */
  const readBlock = (
    declaration: DslDeclaration,
    readEntry: () => void,
  ): NonNullable<DslDeclaration["block"]> => {
    const from = position;
    position += 1;
    for (;;) {
      skipTrivia();
      const isProperty =
        propertyFormOf(declaration.kind, peekWord()?.text ?? "") !== undefined;
      if (atEnd() || (atDeclaration() && !isProperty)) {
        error({ from, to: from + 1 }, "This `{` is never closed.");
        return { from, to: position, closed: false };
      }
      if (text[position] === "}") {
        position += 1;
        return { from, to: position, closed: true };
      }
      const start = position;
      readEntry();
      if (position === start) {
        skipLine();
        position = Math.max(position, start + 1);
        error({ from: start, to: position }, "This cannot be read here.");
      }
    }
  };

  /** A block that holds properties and nothing else. */
  const readPropertyEntry = (declaration: DslDeclaration) => (): void => {
    const word = readWord();
    if (word === null) {
      return;
    }
    const form = propertyFormOf(declaration.kind, word.text);
    if (form === undefined) {
      unknownProperty(declaration, word);
    } else {
      readProperty(declaration, word, form);
    }
  };

  /** To what ends a property in square brackets: `,`, `]`, or the line. */
  const skipBracketEntry = (): void => skipTo(",]{");

  /**
   * The properties a token type writes in square brackets, the caret on
   * the opening one: `[key: value, …]`. They close on the line they open on.
   */
  const readBrackets = (
    type: DslTypeDeclaration,
  ): NonNullable<DslTypeDeclaration["brackets"]> => {
    const from = position;
    let separated = true;
    position += 1;
    for (;;) {
      skipInline();
      const character = text[position];
      if (character === "]") {
        position += 1;
        return { from, to: position, closed: true };
      }
      if (
        character === undefined ||
        character === "\n" ||
        character === "{" ||
        text.startsWith("//", position)
      ) {
        error(
          { from, to: from + 1 },
          "This `[` is not closed on its line: add `]`.",
        );
        return { from, to: position, closed: false };
      }
      if (character === ",") {
        position += 1;
        separated = true;
        continue;
      }
      if (!separated) {
        error(
          { from: position, to: position + 1 },
          "Two properties in square brackets are separated by `,`.",
        );
      }
      separated = false;
      const start = position;
      const key = readWord();
      if (key === null) {
        skipBracketEntry();
        error(
          { from: start, to: position },
          "A property is written `key: value`, as in `color: #3b82f6`.",
        );
        continue;
      }
      const form = propertyFormOf("type", key.text);
      if (form === undefined) {
        unknownProperty(type, key, skipBracketEntry);
      } else {
        readProperty(type, key, form, skipBracketEntry);
      }
    }
  };

  /**
   * Out of a token that cannot be read: past its closing brace where its
   * line holds one, else to the end of the list or of the line.
   */
  const leaveRow = (): void => {
    skipTo("}]");
    if (text[position] === "}") {
      position += 1;
    }
  };

  /** One token of a scenario, the caret on its opening brace. */
  const readRow = (): DslRow => {
    const from = position;
    position += 1;
    const fields: DslRow["fields"] = [];
    for (;;) {
      skipTrivia();
      if (text[position] === "}") {
        position += 1;
        break;
      }
      const key = readWord();
      if (key === null) {
        error(
          { from, to: position },
          "A token is written `{ dimension: value }`.",
        );
        leaveRow();
        break;
      }
      skipTrivia();
      if (text[position] === ":") {
        position += 1;
      } else {
        error(key, `\`:\` and a value are expected after \`${key.text}\`.`);
      }
      const valueFrom = position;
      skipTrivia();
      const value = readBoolean() ?? readNumber() ?? readText();
      if (value === null) {
        error(key, `\`${key.text}\` takes a number, a text, true or false.`);
        position = valueFrom;
        leaveRow();
        break;
      }
      fields.push({ key, value });
      skipTrivia();
      if (text[position] === ",") {
        position += 1;
      }
    }
    return { from, to: position, fields };
  };

  /** The tokens of a place, the caret on the opening bracket. */
  const readRows = (): DslRows => {
    const from = position;
    position += 1;
    const rows: DslRow[] = [];
    for (;;) {
      skipTrivia();
      if (text[position] === "]") {
        position += 1;
        break;
      }
      if (text[position] !== "{") {
        error(
          { from, to: from + 1 },
          "The tokens of a place are written `[{ dimension: value }, …]`, and this list is not closed.",
        );
        break;
      }
      rows.push(readRow());
      skipTrivia();
      if (text[position] === ",") {
        position += 1;
      }
    }
    return { kind: "rows", from, to: position, rows };
  };

  /** What a scenario sets `target` to, the caret after `=`. */
  const readAssignment = (target: DslWord): DslAssignment => {
    skipInline();
    const value =
      text[position] === "[" ? readRows() : (readBoolean() ?? readNumber());
    if (value === null) {
      error(
        target,
        `\`${target.text}\` takes a number, true or false, or the tokens of a place as \`[{ dimension: value }]\`.`,
      );
      skipLine();
    }
    return { from: target.from, to: value?.to ?? position, target, value };
  };

  /**
   * The text of an expression, from the caret to the character `ends`
   * stops at. `ends` gets that character and how many parentheses are open,
   * and is asked of no character of a quoted name. A comment is read as
   * spaces, so an offset of the expression is the same offset of the text.
   */
  const scanExpression = (
    ends: (character: string, depth: number) => boolean,
  ): string => {
    let depth = 0;
    let written = "";
    let copied = position;
    for (;;) {
      const character = text[position];
      if (character === undefined || ends(character, depth)) {
        return written + text.slice(copied, position);
      }
      if (character === '"') {
        skipQuoted('"', false);
      } else if (text.startsWith("//", position)) {
        const commentFrom = position;
        skipComment();
        written +=
          text.slice(copied, commentFrom) + " ".repeat(position - commentFrom);
        copied = position;
      } else {
        if (character === "(") {
          depth += 1;
        } else if (character === ")") {
          depth = Math.max(depth - 1, 0);
        }
        position += 1;
      }
    }
  };

  /**
   * An expression: to the end of the line, or further while a parenthesis
   * is open. A parenthesis left open ends at a blank line or at a line that
   * opens a declaration, so it does not take the rest of the text with it.
   */
  const readExpression = (): DslExpression | null => {
    skipInline();
    const from = position;
    const written = scanExpression((character, depth) =>
      depth === 0
        ? character === "\n" ||
          character === "{" ||
          text.startsWith("//", position)
        : character === "\n" && startsDeclarationOrBlank(position + 1),
    ).trimEnd();
    return written === ""
      ? null
      : { from, to: from + written.length, text: written };
  };

  /**
   * An expression between braces, the caret on the opening one. It goes on
   * past its line up to the closing brace, and a line that opens a
   * declaration ends one left open.
   */
  const readBracedExpression = (): Pick<
    DslExpressionDeclaration,
    "braces" | "expression"
  > => {
    const open = position;
    position += 1;
    const written = scanExpression(
      (character) =>
        character === "}" ||
        (character === "\n" && startsDeclaration(position + 1)),
    );
    const closed = text[position] === "}";
    if (closed) {
      position += 1;
    } else {
      error({ from: open, to: open + 1 }, "This `{` is never closed.");
    }
    const from = open + 1 + (written.length - written.trimStart().length);
    const expression = written.trim();
    return {
      braces: { from: open, to: position, closed },
      expression:
        expression === ""
          ? null
          : { from, to: from + expression.length, text: expression },
    };
  };

  /** The name after the keyword, on its line. */
  const readName = (keyword: DslWord & { text: DslDeclarationKind }) => {
    skipInline();
    const name = readWord();
    if (name === null) {
      error(
        keyword,
        `A ${labelOf(keyword.text)} needs a name after \`${keyword.text}\`.`,
      );
    }
    return name;
  };

  /**
   * To where the places of a transition go on, on a later line. The caret
   * goes back where that line opens a block or a declaration.
   */
  const skipArcBreak = (): void => {
    skipInline();
    const start = position;
    skipTrivia();
    if (text[position] === "{" || atDeclaration()) {
      position = start;
    }
  };

  /** Places separated by commas, each with its weight. */
  const readArcTerms = (): DslArcTerm[] => {
    const terms: DslArcTerm[] = [];
    let comma: Span | null = null;
    for (;;) {
      skipInline();
      const from = position;
      const first = peekWord();
      const mode =
        first && (dslArcModes as readonly string[]).includes(first.text)
          ? readWord()
          : null;
      skipInline();
      const weight = readNumber();
      skipInline();
      const place = readWord();
      if (place === null) {
        if (mode !== null || weight !== null) {
          error({ from, to: position }, "A place is expected after this.");
        } else if (comma !== null) {
          error(comma, "A place is expected after this comma.");
        }
        return terms;
      }
      terms.push({ from, to: position, place, weight, mode });
      skipInline();
      if (text[position] !== ",") {
        return terms;
      }
      comma = { from: position, to: position + 1 };
      position += 1;
      // A long list goes on after a comma.
      skipArcBreak();
    }
  };

  /**
   * One side of the arrow: places separated by commas, or `()` for no
   * place. `missing` says that nothing stands there, not even `()`.
   */
  const readArcSide = (): { terms: DslArcTerm[]; missing: boolean } => {
    skipArcBreak();
    if (read("noPlace") !== null) {
      return { terms: [], missing: false };
    }
    const reported = diagnostics.length;
    const terms = readArcTerms();
    return {
      terms,
      missing: terms.length === 0 && diagnostics.length === reported,
    };
  };

  /**
   * The arcs of a transition, the caret after its name: a colon, then
   * `Inputs -> Outputs`. Null where the line has no colon.
   */
  const readArcs = (): DslArcs | null => {
    skipInline();
    if (text[position] !== ":") {
      return null;
    }
    const colon = { from: position, to: position + 1 };
    position += 1;
    const inputs = readArcSide();
    const afterInputs = position;
    skipArcBreak();
    if (!text.startsWith("->", position)) {
      position = afterInputs;
      error(
        inputs.missing ? colon : { from: colon.from, to: afterInputs },
        inputs.missing
          ? "The places of a transition are expected after `:`, as in `transition Serve: Waiting -> Served`."
          : "`->` is expected after the places a transition takes tokens from, as in `transition Serve: Waiting -> Served`.",
      );
      return {
        from: colon.from,
        to: position,
        inputs: inputs.terms,
        outputs: [],
        arrow: null,
      };
    }
    const arrow = { from: position, to: position + 2 };
    position += 2;
    const outputs = readArcSide();
    if (inputs.missing) {
      error(
        { from: colon.from, to: arrow.to },
        "A side with no place is written `()`, as in `transition Arrive: () -> Waiting`.",
      );
    }
    if (outputs.missing) {
      error(
        arrow,
        "A side with no place is written `()`, as in `transition Leave: Served -> ()`.",
      );
    }
    return {
      from: colon.from,
      to: position,
      inputs: inputs.terms,
      outputs: outputs.terms,
      arrow,
    };
  };

  /**
   * The type after the colon of a declaration's line, the caret after the
   * name. Null where the line has no colon.
   */
  const readTypeOfLine = (example: string): DslWord | null => {
    skipInline();
    if (text[position] !== ":") {
      return null;
    }
    const colon = { from: position, to: position + 1 };
    position += 1;
    skipInline();
    const type = readWord();
    if (type === null) {
      error(colon, `A type is expected after \`:\`, as in \`${example}\`.`);
    }
    return type;
  };

  /** What every declaration holds, before its line is read past its name. */
  const base = <Kind extends DslDeclarationKind>(
    kind: Kind,
    keyword: DslWord,
    name: DslWord | null,
  ) => ({
    kind,
    keyword,
    from: keyword.from,
    to: keyword.to,
    name,
    block: null,
    properties: [],
  });

  /** One dimension of a token type, in its block: `name: Type`. */
  const readDimensionEntry = (type: DslTypeDeclaration) => (): void => {
    const name = readWord();
    if (name === null) {
      return;
    }
    skipInline();
    const colon = text[position] === ":";
    position += colon ? 1 : 0;
    skipInline();
    const kind = colon ? readWord() : null;
    if (kind === null) {
      error(
        name,
        `A dimension is written \`name: Type\`, as in \`${name.text}: Real\`.`,
      );
      skipLine();
    }
    type.dimensions.push({ from: name.from, to: position, name, type: kind });
    skipInline();
    if (text[position] === ",") {
      position += 1;
    }
  };

  /** What stands after the head of a declaration, on its line, is not read. */
  const refuseRestOfHead = (declaration: DslDeclaration): void => {
    skipInline();
    const from = position;
    skipTo("{");
    if (position > from) {
      const { keyword, name } = declaration;
      const head = `${keyword.text}${name ? ` ${name.text}` : ""}`;
      error(
        { from, to: position },
        `This is not read on the line of a ${labelOf(declaration.kind)}. Its block opens with \`{\`, as in \`${head} { … }\`.`,
      );
    }
  };

  /** The declaration `keyword` opens, the caret after the keyword: its line, then its block. */
  const readDeclaration = (
    keyword: DslWord & { text: DslDeclarationKind },
  ): void => {
    let declaration: DslDeclaration;
    // What reads an entry of the block, where the block holds more than properties.
    let readEntry: (() => void) | undefined;
    switch (keyword.text) {
      case "net": {
        skipInline();
        const net: DslNetDeclaration = {
          ...base("net", keyword, null),
          title: readText(),
        };
        declaration = net;
        break;
      }
      case "type": {
        const type: DslTypeDeclaration = {
          ...base("type", keyword, readName(keyword)),
          dimensions: [],
          brackets: null,
        };
        skipInline();
        if (text[position] === "[") {
          type.brackets = readBrackets(type);
        }
        declaration = type;
        readEntry = readDimensionEntry(type);
        break;
      }
      case "parameter": {
        const name = readName(keyword);
        const type = readTypeOfLine("parameter retries: Integer = 3");
        skipInline();
        let value: DslParameterDeclaration["value"] = null;
        if (text[position] === "=") {
          position += 1;
          skipInline();
          value = readBoolean() ?? readNumber();
        }
        if (value === null) {
          error(
            name ?? keyword,
            "A parameter is written with its value, as in `parameter rate = 0.5`. The value is a number, true or false.",
          );
        }
        const parameter: DslParameterDeclaration = {
          ...base("parameter", keyword, name),
          type,
          value,
        };
        declaration = parameter;
        break;
      }
      case "dynamics": {
        const name = readName(keyword);
        skipInline();
        if (name !== null && text[position] !== ":") {
          error(
            name,
            `A differential equation names the token type it is over, as in \`dynamics ${name.text}: Body\`.`,
          );
        }
        const dynamics: DslDynamicsDeclaration = {
          ...base("dynamics", keyword, name),
          type: readTypeOfLine("dynamics Motion: Body"),
        };
        declaration = dynamics;
        break;
      }
      case "place": {
        const name = readName(keyword);
        const place: DslPlaceDeclaration = {
          ...base("place", keyword, name),
          type: readTypeOfLine("place Inbox: Ticket"),
        };
        declaration = place;
        break;
      }
      case "transition": {
        const transition: DslTransitionDeclaration = {
          ...base("transition", keyword, readName(keyword)),
          arcs: readArcs(),
        };
        declaration = transition;
        break;
      }
      case "metric":
      case "constraint": {
        const name = readName(keyword);
        skipInline();
        let expressionFrom: number | null = null;
        let braces: DslExpressionDeclaration["braces"] = null;
        let expression: DslExpression | null = null;
        if (text[position] === "=") {
          position += 1;
          expressionFrom = position;
          skipInline();
          if (text[position] === "{") {
            ({ braces, expression } = readBracedExpression());
          } else {
            expression = readExpression();
          }
        }
        if (expression === null) {
          error(
            name ?? keyword,
            `A ${keyword.text} is written with its expression, as in \`${keyword.text} Name = expression\`.`,
          );
        }
        const written: DslExpressionDeclaration = {
          ...base(keyword.text, keyword, name),
          expressionFrom,
          braces,
          expression,
        };
        declaration = written;
        break;
      }
      case "scenario": {
        const scenario: DslScenarioDeclaration = {
          ...base("scenario", keyword, readName(keyword)),
          assignments: [],
        };
        declaration = scenario;
        readEntry = () => {
          const word = readWord();
          if (word === null) {
            return;
          }
          const form = propertyFormOf("scenario", word.text);
          skipInline();
          if (text[position] === "=") {
            position += 1;
            scenario.assignments.push(readAssignment(word));
          } else if (form !== undefined) {
            readProperty(scenario, word, form);
          } else {
            error(
              word,
              `A scenario sets a place or a parameter, as in \`${word.text} = 10\`, and takes ${listWords(propertyKeysOf("scenario"))}.`,
            );
            skipLine();
          }
        };
        break;
      }
    }
    refuseRestOfHead(declaration);
    declaration.to = position;
    const afterHead = position;
    // A block opens on the line of its declaration, or on the next one.
    skipInline();
    if (text.startsWith("//", position)) {
      skipComment();
    }
    if (text[position] === "\n") {
      position += 1;
      skipInline();
    }
    if (text[position] === "{") {
      declaration.block = readBlock(
        declaration,
        readEntry ?? readPropertyEntry(declaration),
      );
      declaration.to = position;
    } else {
      position = afterHead;
    }
    declarations.push(declaration);
  };

  for (;;) {
    skipTrivia();
    if (atEnd()) {
      break;
    }
    const start = position;
    if (text[position] === "{") {
      position += 1;
      skipCode();
      error(
        { from: start, to: start + 1 },
        "This block follows no declaration. A block opens on the line of its declaration, or on the next one.",
      );
      continue;
    }
    const word = readWord();
    if (word !== null && isDeclarationKind(word.text)) {
      readDeclaration(word as DslWord & { text: DslDeclarationKind });
      continue;
    }
    position = start;
    skipLine();
    if (text[position] === "}") {
      position += 1;
    }
    error(
      { from: start, to: position },
      `A line here starts a declaration: ${listWords(dslDeclarationKinds)}.`,
    );
  }

  const nets = declarations.filter((declaration) => declaration.kind === "net");
  for (const net of nets.slice(1)) {
    error(net.keyword, "A text has one `net` line.");
  }

  return { document: { declarations, net: nets[0] ?? null }, diagnostics };
};
