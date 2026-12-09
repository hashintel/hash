/**
 * The parser of the net DSL. It reads a text to the end whatever it holds:
 * a line it cannot read gets a diagnostic and the next one is read, so the
 * tree stays usable for completion while the text is being typed.
 */
import {
  dslArcModes,
  dslDeclarationKinds,
  dslDeclarationLabels,
  dslProperties,
  isDeclarationKind,
  listWords,
  type DslArcs,
  type DslArcTerm,
  type DslAssignment,
  type DslBoolean,
  type DslCode,
  type DslColor,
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

const wordPattern = /[A-Za-z_][A-Za-z0-9_]*/y;
const numberPattern = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const colorPattern = /#[0-9A-Za-z]*/y;

/** A function body as the model keeps it: its lines without their shared indentation. */
const dedent = (raw: string): string => {
  const lines = raw.replaceAll("\r\n", "\n").split("\n");
  while (lines.length > 0 && lines[0]!.trim() === "") {
    lines.shift();
  }
  while (lines.length > 0 && lines.at(-1)!.trim() === "") {
    lines.pop();
  }
  let indentation = Infinity;
  for (const line of lines) {
    if (line.trim() !== "") {
      indentation = Math.min(indentation, /^[ \t]*/u.exec(line)![0].length);
    }
  }
  return lines
    .map((line) => line.slice(Math.min(indentation, line.length)).trimEnd())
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

export type DslParseResult = {
  document: DslDocument;
  diagnostics: DslDiagnostic[];
};

/** The tree of `text`, with what in it could not be read. */
export const parseDsl = (text: string): DslParseResult => {
  let position = 0;
  const diagnostics: DslDiagnostic[] = [];
  const declarations: DslDeclaration[] = [];

  const error = (span: Span, message: string): void => {
    diagnostics.push({
      from: span.from,
      to: Math.max(span.to, span.from + 1),
      severity: "error",
      message,
    });
  };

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

  /** To the end of the line, or to the brace that closes the block it is in. */
  const skipLine = (): void => {
    while (!atEnd() && text[position] !== "\n" && text[position] !== "}") {
      position += 1;
    }
  };

  const readWord = (): DslWord | null => {
    wordPattern.lastIndex = position;
    const match = wordPattern.exec(text);
    if (!match) {
      return null;
    }
    const from = position;
    position += match[0].length;
    return { kind: "word", from, to: position, text: match[0] };
  };

  const peekWord = (): DslWord | null => {
    const start = position;
    const word = readWord();
    position = start;
    return word;
  };

  const readNumber = (): DslNumber | null => {
    numberPattern.lastIndex = position;
    const match = numberPattern.exec(text);
    if (!match) {
      return null;
    }
    const from = position;
    position += match[0].length;
    return {
      kind: "number",
      from,
      to: position,
      value: Number(match[0]),
      text: match[0],
    };
  };

  const readText = (): DslText | null => {
    if (text[position] !== '"') {
      return null;
    }
    const from = position;
    let value = "";
    position += 1;
    for (;;) {
      const character = text[position];
      if (character === undefined || character === "\n") {
        error({ from, to: position }, 'This text is not closed: add `"`.');
        break;
      }
      if (character === '"') {
        position += 1;
        break;
      }
      if (character === "\\") {
        const escaped = text[position + 1];
        value += escaped === "n" ? "\n" : (escaped ?? "");
        position = Math.min(position + 2, text.length);
      } else {
        value += character;
        position += 1;
      }
    }
    return { kind: "text", from, to: position, value };
  };

  /** A colour: `#` and the letters and digits after it. */
  const readColor = (): DslColor | null => {
    colorPattern.lastIndex = position;
    const match = colorPattern.exec(text);
    if (!match) {
      return null;
    }
    const from = position;
    position += match[0].length;
    return { kind: "color", from, to: position, value: match[0] };
  };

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

  /** Past a quoted text of TypeScript, the caret on its opening quote. */
  const skipQuoted = (quote: string): void => {
    position += 1;
    while (!atEnd() && text[position] !== quote && text[position] !== "\n") {
      position += text[position] === "\\" ? 2 : 1;
    }
    if (text[position] === quote) {
      position += 1;
    }
    position = Math.min(position, text.length);
  };

  /**
   * Past TypeScript up to the brace that closes the one before the caret,
   * which it reads. Braces in a text, a template or a comment are not
   * counted. False where the text ends first.
   */
  const skipCode = (): boolean => {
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
          if (text[position] === "\\") {
            position += 2;
          } else if (text.startsWith("${", position)) {
            position += 2;
            skipCode();
          } else {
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
    const closed = skipCode();
    const rawTo = closed ? position - 1 : position;
    if (!closed) {
      error({ from, to: from + 1 }, "This `{` is never closed.");
    }
    return {
      kind: "code",
      from,
      to: position,
      code: dedent(text.slice(from + 1, rawTo)),
      raw: { from: from + 1, to: rawTo },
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

  const readValue = (form: DslValueForm): DslValue | null => {
    switch (form) {
      case "text":
        return readText();
      case "number":
        return readNumber();
      case "words":
        return readWords();
      case "color":
        return readColor();
      case "code":
        return text[position] === "{" ? readCode() : null;
      case "codeOrNumber":
        return text[position] === "{" ? readCode() : readNumber();
    }
  };

  /**
   * The value of the property `key`, the caret after the key: a colon and
   * the value, or a function body with or without the colon. `recover` skips
   * what stands where the value is missing.
   */
  const readProperty = (
    declaration: DslDeclaration,
    key: DslWord,
    recover: () => void = skipLine,
  ): void => {
    const form = dslProperties[declaration.kind][key.text]!;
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

  const isProperty = (kind: DslDeclarationKind, word: string): boolean =>
    Object.hasOwn(dslProperties[kind], word);

  const unknownProperty = (declaration: DslDeclaration, word: DslWord) => {
    const label = dslDeclarationLabels[declaration.kind];
    error(
      word,
      `\`${word.text}\` is not a property of a ${label}. A ${label} takes ${listWords(Object.keys(dslProperties[declaration.kind]))}.`,
    );
    skipLine();
  };

  /**
   * A block, the caret on its opening brace. `readEntry` reads one entry
   * and leaves the caret where it is when it finds none.
   */
  const readBlock = (
    readEntry: () => void,
  ): NonNullable<DslDeclaration["block"]> => {
    const from = position;
    position += 1;
    for (;;) {
      skipTrivia();
      if (atEnd()) {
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
    if (isProperty(declaration.kind, word.text)) {
      readProperty(declaration, word);
    } else if (
      word.text === "type" &&
      (declaration.kind === "place" || declaration.kind === "parameter")
    ) {
      // The type stands on the line of the declaration.
      skipInline();
      if (text[position] === ":") {
        position += 1;
        skipInline();
      }
      const type = readWord()?.text;
      const name = declaration.name?.text;
      error(
        word,
        declaration.kind === "place"
          ? `The token type of a place stands on its line, after a colon: \`place ${name ?? "Inbox"}: ${type ?? "Ticket"}\`.`
          : `The type of a parameter stands on its line, after a colon: \`parameter ${name ?? "retries"}: ${type ?? "Integer"} = …\`.`,
      );
      skipLine();
    } else {
      unknownProperty(declaration, word);
    }
  };

  /** To what ends a property in square brackets: `,`, `]`, or the line. */
  const skipBracketEntry = (): void => {
    while (
      !atEnd() &&
      !",]{\n".includes(text[position]!) &&
      !text.startsWith("//", position)
    ) {
      if (text[position] === '"') {
        skipQuoted('"');
      } else {
        position += 1;
      }
    }
  };

  /**
   * The properties a declaration writes in square brackets, the caret on
   * the opening one: `[key: value, …]`. They close on the line they open on.
   */
  const readBrackets = (
    declaration: DslDeclaration,
  ): NonNullable<DslTypeDeclaration["brackets"]> => {
    const from = position;
    const label = dslDeclarationLabels[declaration.kind];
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
        position = Math.max(position, start + 1);
        error(
          { from: start, to: position },
          "A property is written `key: value`, as in `color: #3b82f6`.",
        );
        continue;
      }
      if (!isProperty(declaration.kind, key.text)) {
        error(
          key,
          `\`${key.text}\` is not a property of a ${label}. A ${label} takes ${listWords(Object.keys(dslProperties[declaration.kind]))}.`,
        );
        skipBracketEntry();
        continue;
      }
      readProperty(declaration, key, skipBracketEntry);
    }
  };

  /** The places on one side of a rule of arcs, each with its weight. */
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
      // A long rule goes on after a comma.
      skipTrivia();
    }
  };

  /** The line of arcs of a transition. Null where the line is not one. */
  const readArcs = (): DslArcs | null => {
    const from = position;
    const inputs = readArcTerms();
    skipInline();
    if (!text.startsWith("->", position)) {
      position = from;
      skipLine();
      error(
        { from, to: position },
        `This is neither the arcs of the transition, which read \`Inputs -> Outputs\`, nor one of its properties: ${listWords(Object.keys(dslProperties.transition))}.`,
      );
      return null;
    }
    const arrow = { from: position, to: position + 2 };
    position += 2;
    const outputs = readArcTerms();
    return { from, to: position, inputs, outputs, arrow };
  };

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
        break;
      }
      skipTrivia();
      if (text[position] === ":") {
        position += 1;
      } else {
        error(key, `\`:\` and a value are expected after \`${key.text}\`.`);
      }
      skipTrivia();
      const value = readBoolean() ?? readNumber() ?? readText();
      if (value === null) {
        error(key, `\`${key.text}\` takes a number, a text, true or false.`);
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

  /** Whether the line that starts at `lineStart` is blank or opens a declaration. */
  const startsDeclarationOrBlank = (lineStart: number): boolean => {
    const end = text.indexOf("\n", lineStart);
    const line = text.slice(lineStart, end === -1 ? text.length : end).trim();
    return line === "" || isDeclarationKind(/^[A-Za-z_]*/u.exec(line)![0]);
  };

  /**
   * Whether the line that starts at `lineStart` opens a declaration: a
   * keyword and, after a space, a name or a title. No expression reads two
   * names in a row.
   */
  const startsDeclaration = (lineStart: number): boolean => {
    const end = text.indexOf("\n", lineStart);
    const line = text.slice(lineStart, end === -1 ? text.length : end);
    const keyword = /^[ \t]*([a-z]+)[ \t]+[A-Za-z_"]/u.exec(line)?.[1];
    return keyword !== undefined && isDeclarationKind(keyword);
  };

  /** Past a quoted name of an expression, which ends with its line at the latest. */
  const skipQuotedName = (): void => {
    position += 1;
    while (!atEnd() && text[position] !== '"' && text[position] !== "\n") {
      position += 1;
    }
    if (text[position] === '"') {
      position += 1;
    }
  };

  /**
   * An expression: to the end of the line, or further while a parenthesis
   * is open. A comment on a line inside the parentheses is read as spaces,
   * so an offset of the expression is the same offset of the text.
   */
  const readExpression = (): DslExpression | null => {
    skipInline();
    const from = position;
    let depth = 0;
    let written = "";
    let copied = position;
    while (!atEnd()) {
      const character = text[position]!;
      if (character === '"') {
        skipQuotedName();
        continue;
      }
      if (text.startsWith("//", position)) {
        if (depth === 0) {
          break;
        }
        const commentFrom = position;
        skipComment();
        written +=
          text.slice(copied, commentFrom) + " ".repeat(position - commentFrom);
        copied = position;
        continue;
      }
      if (character === "(") {
        depth += 1;
      } else if (character === ")") {
        depth = Math.max(depth - 1, 0);
      } else if (depth === 0 && (character === "\n" || character === "{")) {
        break;
      } else if (character === "\n" && startsDeclarationOrBlank(position + 1)) {
        // A parenthesis left open does not take the rest of the text with it.
        break;
      }
      position += 1;
    }
    written = (written + text.slice(copied, position)).trimEnd();
    return written === ""
      ? null
      : { from, to: from + written.length, text: written };
  };

  /**
   * An expression between braces, the caret on the opening one. It goes on
   * past its line up to the closing brace, and a line that opens a
   * declaration ends one left open. A comment is read as spaces, as in
   * `readExpression`.
   */
  const readBracedExpression = (): Pick<
    DslExpressionDeclaration,
    "braces" | "expression"
  > => {
    const open = position;
    position += 1;
    let written = "";
    let copied = position;
    let closed = false;
    while (!atEnd()) {
      const character = text[position]!;
      if (character === "}") {
        closed = true;
        break;
      }
      if (character === '"') {
        skipQuotedName();
      } else if (text.startsWith("//", position)) {
        const commentFrom = position;
        skipComment();
        written +=
          text.slice(copied, commentFrom) + " ".repeat(position - commentFrom);
        copied = position;
      } else if (character === "\n" && startsDeclaration(position + 1)) {
        break;
      } else {
        position += 1;
      }
    }
    written += text.slice(copied, position);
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
        `A ${dslDeclarationLabels[keyword.text]} needs a name after \`${keyword.text}\`.`,
      );
    }
    return name;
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
    const written = `A dimension is written \`name: Type\`, as in \`${name.text}: Real\`.`;
    const inBrackets = `\`${name.text}\` is a property of the token type. It goes in square brackets after the name, as in \`type ${type.name?.text ?? "Name"} [${name.text}: …]\`.`;
    skipInline();
    if (text[position] !== ":") {
      if (isProperty("type", name.text)) {
        error(name, inBrackets);
      } else {
        error(name, written);
        type.dimensions.push({
          from: name.from,
          to: name.to,
          name,
          type: null,
        });
      }
      skipLine();
      return;
    }
    position += 1;
    skipInline();
    const kind = readWord();
    if (kind === null) {
      // A color or a text after the colon: a property, not a dimension.
      const isValue = text[position] === "#" || text[position] === '"';
      if (isValue && isProperty("type", name.text)) {
        error(name, inBrackets);
        skipLine();
        return;
      }
      error(name, written);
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
    while (
      !atEnd() &&
      text[position] !== "\n" &&
      text[position] !== "{" &&
      !text.startsWith("//", position)
    ) {
      position += 1;
    }
    if (position > from) {
      const { keyword, name } = declaration;
      const head = `${keyword.text}${name ? ` ${name.text}` : ""}`;
      error(
        { from, to: position },
        declaration.kind === "type"
          ? `This is not read on the line of a token type. Its properties go in square brackets and its dimensions in a block: \`${head} [color: #3b82f6] { age: Real }\`.`
          : `This is not read on the line of a ${dslDeclarationLabels[declaration.kind]}. Its properties go in a block: \`${head} { … }\`.`,
      );
    }
  };

  const readDeclaration = (
    keyword: DslWord & { text: DslDeclarationKind },
  ): void => {
    let declaration: DslDeclaration;
    let readEntry: () => void;
    switch (keyword.text) {
      case "net": {
        skipInline();
        const net: DslNetDeclaration = {
          ...base("net", keyword, null),
          title: readText(),
        };
        declaration = net;
        readEntry = readPropertyEntry(net);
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
        readEntry = readPropertyEntry(parameter);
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
        readEntry = readPropertyEntry(dynamics);
        break;
      }
      case "place": {
        const name = readName(keyword);
        const place: DslPlaceDeclaration = {
          ...base("place", keyword, name),
          type: readTypeOfLine("place Inbox: Ticket"),
        };
        declaration = place;
        readEntry = readPropertyEntry(place);
        break;
      }
      case "transition": {
        const transition: DslTransitionDeclaration = {
          ...base("transition", keyword, readName(keyword)),
          arcs: null,
        };
        declaration = transition;
        readEntry = () => {
          const word = peekWord();
          if (word !== null && isProperty("transition", word.text)) {
            position = word.to;
            readProperty(transition, word);
            return;
          }
          const arcs = readArcs();
          if (arcs === null) {
            return;
          }
          if (transition.arcs === null) {
            transition.arcs = arcs;
          } else {
            error(
              arcs,
              "A transition has one line of arcs. Write every place on it, as in `A, B -> C, D`.",
            );
          }
        };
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
        readEntry = readPropertyEntry(written);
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
          skipInline();
          if (text[position] === "=") {
            position += 1;
            scenario.assignments.push(readAssignment(word));
          } else if (isProperty("scenario", word.text)) {
            readProperty(scenario, word);
          } else {
            error(
              word,
              `A scenario sets a place or a parameter, as in \`${word.text} = 10\`, and takes ${listWords(Object.keys(dslProperties.scenario))}.`,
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
      declaration.block = readBlock(readEntry);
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

  const [, ...moreNets] = declarations.filter(
    (declaration) => declaration.kind === "net",
  );
  for (const net of moreNets) {
    error(net.keyword, "A text has one `net` line.");
  }

  return { document: { declarations }, diagnostics };
};
