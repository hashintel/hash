/**
 * Renames what a piece of user code reads of the net: the places it reads
 * through `input` and `state.places` or returns as the keys of a record, or
 * through `places` in the visualizer of a net, the parameters it reads through `parameters` and `scenario`, the metrics it
 * reads through `metrics`, and the token attributes it reads or writes.
 *
 * It works on the tokens of the code, with no parser: user code is checked
 * by the TypeScript compiler, which is not loaded where a document is
 * opened. That is enough for the forms code reads the net by, which are
 * few, and it leaves everything else as written, comments and spacing
 * included. Of JSX it reads the expressions in braces and skips the rest.
 * A local keeps its name, so `{ name }` becomes `{ renamed: name }`, except
 * among the parameters of a function, where the compiler takes no such
 * pattern: there the local is renamed with the name it reads.
 * What it cannot follow is a name reached another way, such as
 * `const places = input; places.Queue`: the checks of the net report such
 * code once the name it reads is gone. Nor can it tell one scope from
 * another, so code that binds a local called `metrics` anywhere keeps what
 * it reads after `metrics.` as written: there the word may be that local.
 *
 * It has no types either. A token attribute is renamed as a property of
 * that name, whatever it is read off, but for what the tokens show to be no
 * token: a place, or a local the code binds to a place and to nothing else,
 * as `queue` of `const queue = input.Queue`.
 */

export type CodeRenames = {
  /**
   * Places by the name code reads them by: a key of `input`, of
   * `state.places`, of the `places` of a net's visualizer, and of the record
   * a kernel or a scenario's code returns. A net's visualizer returns a
   * picture, so the keys of its records are its own.
   * A port of an instance is named `<instance>::<port>`.
   */
  places?: ReadonlyMap<string, string>;
  /** What is read after `parameters.`. */
  parameters?: ReadonlyMap<string, string>;
  /** What is read after `scenario.`. */
  scenarioParameters?: ReadonlyMap<string, string>;
  /** What is read after `metrics.`. */
  metrics?: ReadonlyMap<string, string>;
  /**
   * Token attributes: any other property read with a dot, and any key of a
   * record or of a destructuring pattern. A property read straight off a
   * place is not one, nor off a local that holds a place:
   * `input.Queue.count` is the number of its tokens.
   */
  attributes?: ReadonlyMap<string, string>;
};

/** The maps of `renames` that are there, one per kind of name. */
export const renameMaps = (
  renames: CodeRenames,
): ReadonlyMap<string, string>[] =>
  [
    renames.places,
    renames.parameters,
    renames.scenarioParameters,
    renames.metrics,
    renames.attributes,
  ].filter((map) => map !== undefined);

type Token =
  | { kind: "word"; text: string; from: number; to: number }
  | { kind: "string"; value: string; quote: string; from: number; to: number }
  | {
      kind: "punctuation";
      text: string;
      from: number;
      to: number;
      /** The brace of a JSX expression, which holds code and is no record. */
      container?: true;
    }
  | { kind: "other"; from: number; to: number };

const isPunctuation = (token: Token | undefined, text: string): boolean =>
  token?.kind === "punctuation" && token.text === text;

const isWord = (token: Token | undefined, text: string): boolean =>
  token?.kind === "word" && token.text === text;

const wordStart = /[A-Za-z_$]/u;
const wordPart = /[A-Za-z0-9_$]/u;
const space = /\s/u;

/**
 * Words after which an expression starts: a `/` there opens a regular
 * expression, not a division, and a `<` a JSX element, not a comparison.
 */
const beforeExpression = new Set([
  "return",
  "typeof",
  "case",
  "default",
  "in",
  "of",
  "delete",
  "void",
  "throw",
  "new",
  "else",
  "do",
  "yield",
  "await",
]);

/**
 * How many JSX elements may stand one inside the other and still be read.
 * Reading an element calls for the reading of each one inside it, so the
 * depth of the elements is the depth of the calls, and the limit keeps them
 * within what the engine's stack holds.
 */
const elementDepthLimit = 256;

/**
 * The tokens of JavaScript source, as far as renaming needs them: words,
 * plain string literals with their value, punctuation one character at a
 * time, and everything else skipped whole. The expressions inside a
 * template literal are read as code. With `jsx`, so are the expressions
 * inside a JSX element, whose tags and text are skipped. Null where the text
 * cannot be read to its end: an unfinished string, comment or element, or
 * elements nested past `elementDepthLimit`.
 */
const tokenize = (code: string, jsx: boolean): Token[] | null => {
  const tokens: Token[] = [];
  /** Ends of the template literals an expression is being read inside of. */
  const templateDepths: number[] = [];
  let braceDepth = 0;
  /** How many JSX elements the one being read stands inside of. */
  let elementDepth = 0;
  let position = 0;

  const readTemplate = (start: number): number | null => {
    // `start` is just past a backtick or the `}` that ends an expression.
    let index = start;
    while (index < code.length) {
      const char = code[index]!;
      if (char === "\\") {
        index += 2;
      } else if (char === "`") {
        return index + 1;
      } else if (char === "$" && code[index + 1] === "{") {
        templateDepths.push(braceDepth);
        braceDepth += 1;
        return index + 2;
      } else {
        index += 1;
      }
    }
    return null;
  };

  /** Whether what came last leaves an expression to start here. */
  const expressionStarts = (): boolean => {
    const previous = tokens.at(-1);
    return (
      previous === undefined ||
      (previous.kind === "punctuation" && !")]".includes(previous.text)) ||
      (previous.kind === "word" && beforeExpression.has(previous.text))
    );
  };

  /** Records what was skipped since `from`, so the tokens on its two sides do not meet. */
  const skipped = (from: number): void => {
    if (position > from) {
      tokens.push({ kind: "other", from, to: position });
    }
  };

  /** Reads the `{…}` of a JSX expression, whose braces are marked as such. */
  const readContainer = (): boolean => {
    const depth = braceDepth;
    tokens.push({
      kind: "punctuation",
      text: "{",
      from: position,
      to: position + 1,
      container: true,
    });
    position += 1;
    braceDepth += 1;
    // eslint-disable-next-line no-use-before-define -- mutual recursion
    if (!readCode(depth) || code[position] !== "}") {
      return false;
    }
    tokens.push({
      kind: "punctuation",
      text: "}",
      from: position,
      to: position + 1,
      container: true,
    });
    position += 1;
    braceDepth -= 1;
    return true;
  };

  /**
   * Reads a JSX element from its `<` to the end of its closing tag. Its
   * name, its attributes' names and strings and its text are skipped, and
   * the expressions in braces are read as code.
   */
  const readElementParts = (): boolean => {
    let from = position;
    position += 1;
    // A fragment `<>` has no name and no attributes.
    if (code[position] !== ">") {
      for (;;) {
        const char = code[position];
        if (char === undefined) {
          return false;
        }
        if (char === "/" && code[position + 1] === ">") {
          position += 2;
          skipped(from);
          return true;
        }
        if (char === ">") {
          break;
        }
        if (char === "{") {
          skipped(from);
          if (!readContainer()) {
            return false;
          }
          from = position;
        } else if (char === '"' || char === "'") {
          const end = code.indexOf(char, position + 1);
          if (end === -1) {
            return false;
          }
          position = end + 1;
        } else {
          position += 1;
        }
      }
    }
    position += 1;
    for (;;) {
      const char = code[position];
      if (char === undefined) {
        return false;
      }
      if (char === "{") {
        skipped(from);
        if (!readContainer()) {
          return false;
        }
        from = position;
      } else if (char === "<" && code[position + 1] === "/") {
        const end = code.indexOf(">", position);
        if (end === -1) {
          return false;
        }
        position = end + 1;
        skipped(from);
        return true;
      } else if (char === "<") {
        skipped(from);
        // eslint-disable-next-line no-use-before-define -- mutual recursion
        if (!readElement()) {
          return false;
        }
        from = position;
      } else {
        position += 1;
      }
    }
  };

  /** Reads a JSX element, unless it stands too deep inside others to be read. */
  const readElement = (): boolean => {
    if (elementDepth === elementDepthLimit) {
      return false;
    }
    elementDepth += 1;
    const read = readElementParts();
    elementDepth -= 1;
    return read;
  };

  /**
   * Reads code to the end of the text, or, inside a JSX expression, to the
   * `}` that brings the brace depth back to `until`, which is left unread.
   * False where the text cannot be read that far.
   */
  const readCode = (until: number | null): boolean => {
    while (position < code.length) {
      const char = code[position]!;
      const from = position;
      if (space.test(char)) {
        position += 1;
      } else if (char === "/" && code[position + 1] === "/") {
        const end = code.indexOf("\n", position);
        position = end === -1 ? code.length : end;
      } else if (char === "/" && code[position + 1] === "*") {
        const end = code.indexOf("*/", position + 2);
        if (end === -1) {
          return false;
        }
        position = end + 2;
      } else if (char === '"' || char === "'") {
        let index = position + 1;
        let value = "";
        let plain = true;
        while (index < code.length && code[index] !== char) {
          if (code[index] === "\\") {
            plain = false;
            index += 1;
          }
          if (code[index] === "\n") {
            return false;
          }
          value += code[index] ?? "";
          index += 1;
        }
        if (index >= code.length) {
          return false;
        }
        position = index + 1;
        // A string written with an escape is left alone: its value is not its text.
        tokens.push(
          plain
            ? { kind: "string", value, quote: char, from, to: position }
            : { kind: "other", from, to: position },
        );
      } else if (char === "`") {
        const end = readTemplate(position + 1);
        if (end === null) {
          return false;
        }
        position = end;
        tokens.push({ kind: "other", from, to: position });
      } else if (wordStart.test(char)) {
        let index = position + 1;
        while (index < code.length && wordPart.test(code[index]!)) {
          index += 1;
        }
        position = index;
        tokens.push({
          kind: "word",
          text: code.slice(from, index),
          from,
          to: index,
        });
      } else if (/[0-9]/u.test(char)) {
        let index = position + 1;
        while (index < code.length && /[0-9A-Za-z_.]/u.test(code[index]!)) {
          index += 1;
        }
        position = index;
        tokens.push({ kind: "other", from, to: index });
      } else if (
        jsx &&
        char === "<" &&
        (code[position + 1] === ">" ||
          wordStart.test(code[position + 1] ?? "")) &&
        expressionStarts()
      ) {
        if (!readElement()) {
          return false;
        }
      } else if (char === "/") {
        // Neither the `/` of a closing tag nor that of `/>` starts one.
        const startsRegex =
          expressionStarts() &&
          !isPunctuation(tokens.at(-1), "<") &&
          code[position + 1] !== ">";
        if (!startsRegex) {
          position += 1;
          tokens.push({ kind: "punctuation", text: char, from, to: position });
          continue;
        }
        let index = position + 1;
        let inClass = false;
        while (index < code.length && (inClass || code[index] !== "/")) {
          if (code[index] === "\\") {
            index += 1;
          } else if (code[index] === "[") {
            inClass = true;
          } else if (code[index] === "]") {
            inClass = false;
          } else if (code[index] === "\n") {
            return false;
          }
          index += 1;
        }
        if (index >= code.length) {
          return false;
        }
        index += 1;
        while (index < code.length && wordPart.test(code[index]!)) {
          index += 1;
        }
        position = index;
        tokens.push({ kind: "other", from, to: index });
      } else {
        if (char === "{") {
          braceDepth += 1;
        } else if (char === "}") {
          if (until !== null && braceDepth - 1 === until) {
            return true;
          }
          braceDepth -= 1;
          if (templateDepths.at(-1) === braceDepth) {
            // The expression of a template literal ends: back to its text.
            templateDepths.pop();
            const end = readTemplate(position + 1);
            if (end === null) {
              return false;
            }
            position = end;
            tokens.push({ kind: "other", from, to: position });
            continue;
          }
        }
        position += 1;
        tokens.push({ kind: "punctuation", text: char, from, to: position });
      }
    }
    return until === null;
  };

  return readCode(null) ? tokens : null;
};

const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

/** The words that declare a local. */
const declarations: ReadonlySet<string> = new Set(["const", "let", "var"]);

/** What the keys of a pattern are looked up in where none of them is a name the net gives. */
const noRenames: ReadonlyMap<string, string> = new Map();

type Edit = { from: number; to: number; text: string };

/** The first place in `sorted` that holds `value` or more, or its length where none does. */
const firstFrom = (sorted: readonly number[], value: number): number => {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sorted[middle]! < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/** What the code may hold that other code of a net does not. */
export type CodeForm = {
  /**
   * JSX, as a visualizer does. Everywhere else a `<` after an operator is a
   * comparison or a type argument.
   */
  jsx?: boolean;
  /**
   * The places of the net under the word `places`, as the visualizer of a
   * net reads them, where the key of a record names no place. Everywhere
   * else they are under `state.places`, and a `places` alone is a name the
   * code gave.
   */
  readsPlaces?: boolean;
};

export type RewrittenCode = {
  code: string;
  /** How many names were rewritten. */
  count: number;
  /** False where the code could not be read to its end and is left as it was. */
  read: boolean;
};

/**
 * Whether `code` can be read to its end, which `rewriteCodeReferences` does
 * not try where it has no rename to carry.
 */
export const canReadCode = (
  code: string,
  { jsx = false }: CodeForm = {},
): boolean => code.trim() === "" || tokenize(code, jsx) !== null;

/**
 * `code` with the names of `renames` written as their new names, wherever
 * the code reads the net by one of them. Code no rename concerns comes back
 * as it is, the same string.
 */
export const rewriteCodeReferences = (
  code: string,
  renames: CodeRenames,
  { jsx = false, readsPlaces = false }: CodeForm = {},
): RewrittenCode => {
  const hasRenames = renameMaps(renames).some((map) => map.size > 0);
  if (!hasRenames || code.trim() === "") {
    return { code, count: 0, read: true };
  }
  const tokens = tokenize(code, jsx);
  if (tokens === null) {
    return { code, count: 0, read: false };
  }

  /** The places a key can name in a record, or in a pattern of nothing the net gives. */
  const placesByKey = readsPlaces ? undefined : renames.places;

  const edits: Edit[] = [];
  /** The tokens an edit already covers, by index. */
  const settled = new Set<number>();

  // The brackets of the code: where each one closes, where each one opened,
  // and the one each token stands straight inside of.
  const closes = new Map<number, number>();
  const openers = new Map<number, number>();
  const enclosing: number[] = [];
  const opened: number[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.kind === "punctuation" && "})]".includes(token.text)) {
      const opener = opened.pop();
      if (opener !== undefined) {
        closes.set(opener, index);
        openers.set(index, opener);
      }
    }
    enclosing[index] = opened.at(-1) ?? -1;
    if (token.kind === "punctuation" && "{([".includes(token.text)) {
      opened.push(index);
    }
  }

  /**
   * The token that follows the one at `index` in the bracket the two stand
   * in: past what the token holds, where it opens a bracket of its own. A
   * walk in these steps reads code that nests functions once, and not once
   * for every function around a token.
   */
  const past = (index: number): number => (closes.get(index) ?? index) + 1;

  /** Whether the token opens a record or a pattern: a brace that is not that of a JSX expression. */
  const opensRecord = (index: number): boolean => {
    const token = tokens[index];
    return (
      token?.kind === "punctuation" &&
      token.text === "{" &&
      token.container !== true
    );
  };

  /** Whether the token is the last word of what code reads places off: `input`, the `places` of `state.places`, or a net visualizer's `places`. */
  const ownsPlaces = (index: number): boolean => {
    const owner = tokens[index];
    if (readsPlaces) {
      return isWord(owner, "places");
    }
    if (isWord(owner, "input")) {
      return !isPunctuation(tokens[index - 1], ".");
    }
    return (
      isWord(owner, "places") &&
      isPunctuation(tokens[index - 1], ".") &&
      isWord(tokens[index - 2], "state") &&
      !isPunctuation(tokens[index - 3], ".")
    );
  };

  /**
   * The token after `owner.Place` or `owner["Place"]`, where the token at
   * `index` is the last word of what code reads places off. What code reads
   * there is the place's own, such as `count`, and no token attribute.
   */
  const afterPlace = (index: number): number | undefined => {
    if (!ownsPlaces(index)) {
      return undefined;
    }
    if (
      isPunctuation(tokens[index + 1], ".") &&
      tokens[index + 2]?.kind === "word"
    ) {
      return index + 3;
    }
    return isPunctuation(tokens[index + 1], "[") &&
      tokens[index + 2]?.kind === "string" &&
      isPunctuation(tokens[index + 3], "]")
      ? index + 4
      : undefined;
  };

  /** Whether the token goes on reading what stands before it: `.name`, `?.name`, `[…]` or a call. */
  const readsOn = (index: number): boolean =>
    isPunctuation(tokens[index], ".") ||
    isPunctuation(tokens[index], "[") ||
    isPunctuation(tokens[index], "(") ||
    (isPunctuation(tokens[index], "?") &&
      isPunctuation(tokens[index + 1], "."));

  /** Whether `=>` follows the token. */
  const beforeArrow = (index: number): boolean =>
    isPunctuation(tokens[index + 1], "=") &&
    isPunctuation(tokens[index + 2], ">");

  /** Whether the parentheses from `open` to `close` hold the parameters of a function. */
  const holdsParameters = (open: number, close: number): boolean =>
    isPunctuation(tokens[open], "(") &&
    (beforeArrow(close) ||
      isWord(tokens[open - 1], "function") ||
      (tokens[open - 1]?.kind === "word" &&
        isWord(tokens[open - 2], "function")));

  /**
   * The locals that hold a place: `queue` of `const queue = input.Queue`,
   * and the locals of `const { Queue, Served: served } = input`. What code
   * reads straight off one is the place's own, as it is off `input.Queue`.
   *
   * With no parser a local is a word, wherever it stands. So a word counts
   * only where the code binds it to nothing else: `otherLocals` are the
   * words it declares as anything else, or takes as a parameter.
   */
  const placeLocals = new Set<string>();
  const otherLocals = new Set<string>();

  /** Whether the bracket at `open` holds the pattern of a declaration, as the braces of `const { … } = …`. */
  const declaresPattern = (open: number): boolean => {
    const declaration = tokens[open - 1];
    return (
      declaration?.kind === "word" &&
      declarations.has(declaration.text) &&
      !isPunctuation(tokens[open - 2], ".") &&
      closes.has(open) &&
      (opensRecord(open) || isPunctuation(tokens[open], "["))
    );
  };

  /**
   * Whether the locals straight inside the pattern at `open` hold places:
   * a pattern of braces that a `const` takes off `input` or `state.places`
   * whole.
   */
  const takesPlaces = (open: number): boolean => {
    const close = closes.get(open);
    if (close === undefined) {
      return false;
    }
    const owner = isWord(tokens[close + 2], "state") ? close + 4 : close + 2;
    return (
      isWord(tokens[open - 1], "const") &&
      opensRecord(open) &&
      isPunctuation(tokens[close + 1], "=") &&
      ownsPlaces(owner) &&
      !readsOn(owner + 1)
    );
  };

  // What each bracket stands in, by its opener: the parameters of a function,
  // or the pattern of a declaration. The parentheses of the parameters and
  // the bracket of the pattern count as standing in their own. A bracket
  // opens after the one around it, so that one's answer is there to read.
  const amongParameters: boolean[] = [];
  const amongPattern: boolean[] = [];
  for (const [index, token] of tokens.entries()) {
    const around = enclosing[index] ?? -1;
    const close = closes.get(index);
    if (close !== undefined) {
      amongParameters[index] =
        holdsParameters(index, close) || amongParameters[around] === true;
      amongPattern[index] =
        declaresPattern(index) || amongPattern[around] === true;
      continue;
    }
    if (token.kind !== "word") {
      continue;
    }
    if (amongParameters[around] === true) {
      otherLocals.add(token.text);
    }
    if (!declaresPattern(around)) {
      if (amongPattern[around] === true) {
        otherLocals.add(token.text);
      }
      continue;
    }
    // Straight inside a declared pattern. Its locals hold places where the
    // pattern takes places, and a key there is the name of a place and no
    // local.
    const ofPlaces = takesPlaces(around);
    const next = tokens[index + 1];
    if (!(ofPlaces && isPunctuation(next, ":"))) {
      const local =
        ofPlaces &&
        (index + 1 === closes.get(around) || isPunctuation(next, ","));
      (local ? placeLocals : otherLocals).add(token.text);
    }
    // A pattern around this one binds the word to something else.
    if (amongPattern[enclosing[around] ?? -1] === true) {
      otherLocals.add(token.text);
    }
  }
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== "word") {
      continue;
    }
    // A parameter written without parentheses: `queue => …`.
    if (beforeArrow(index)) {
      otherLocals.add(token.text);
      continue;
    }
    if (
      !declarations.has(token.text) ||
      isPunctuation(tokens[index - 1], ".")
    ) {
      continue;
    }
    const constant = token.text === "const";
    const target = tokens[index + 1];
    if (target?.kind === "word") {
      // `const queue = input.Queue` or `= state.places.Queue`, and nothing
      // read off the place.
      const from = index + 3;
      const end = afterPlace(isWord(tokens[from], "state") ? from + 2 : from);
      const holdsPlace =
        constant &&
        isPunctuation(tokens[index + 2], "=") &&
        end !== undefined &&
        !readsOn(end);
      (holdsPlace ? placeLocals : otherLocals).add(target.text);
    }
  }

  /** Whether the word at `index` is a local that holds a place. */
  const holdsPlace = (index: number): boolean => {
    const token = tokens[index];
    return (
      token?.kind === "word" &&
      placeLocals.has(token.text) &&
      !otherLocals.has(token.text) &&
      !isPunctuation(tokens[index - 1], ".")
    );
  };

  /** The map a name read after `owner.` is looked up in, where the owner is one the net gives. */
  const ownedBy = (index: number): ReadonlyMap<string, string> | undefined => {
    // `index` is the token of the owner's last word: `input`, `parameters`,
    // `scenario`, `metrics`, or the `places` of `state.places`.
    if (ownsPlaces(index)) {
      return renames.places;
    }
    const owner = tokens[index];
    if (owner?.kind !== "word" || isPunctuation(tokens[index - 1], ".")) {
      return undefined;
    }
    switch (owner.text) {
      case "parameters":
        return renames.parameters;
      case "scenario":
        return renames.scenarioParameters;
      case "metrics":
        // A local of that name hides the metrics of the net, and what is
        // read off it is its own.
        return otherLocals.has(owner.text) || placeLocals.has(owner.text)
          ? undefined
          : renames.metrics;
      default:
        return undefined;
    }
  };

  /** A name as a property after a dot, or in brackets where it is no identifier. */
  const asMember = (name: string, quote = '"'): string =>
    identifier.test(name) ? `.${name}` : `[${quote}${name}${quote}]`;

  // `owner.name` and `owner["name"]`.
  for (const index of tokens.keys()) {
    const map = ownedBy(index);
    if (map === undefined) {
      continue;
    }
    const next = tokens[index + 1];
    const name = tokens[index + 2];
    if (isPunctuation(next, ".") && name?.kind === "word") {
      const renamed = map.get(name.text);
      settled.add(index + 2);
      if (renamed !== undefined && renamed !== name.text) {
        edits.push({ from: next!.from, to: name.to, text: asMember(renamed) });
      }
    } else if (
      isPunctuation(next, "[") &&
      name?.kind === "string" &&
      isPunctuation(tokens[index + 3], "]")
    ) {
      const renamed = map.get(name.value);
      if (renamed !== undefined && renamed !== name.value) {
        edits.push({
          from: next!.from,
          to: tokens[index + 3]!.to,
          text: asMember(renamed, name.quote),
        });
      }
    }
  }

  // `const { name } = owner`: the keys of the pattern are names of the owner.
  const patternOwners = new Map<number, ReadonlyMap<string, string>>();
  for (const [index, token] of tokens.entries()) {
    if (!isPunctuation(token, "}") || !isPunctuation(tokens[index + 1], "=")) {
      continue;
    }
    if (
      isPunctuation(tokens[index + 2], "=") ||
      isPunctuation(tokens[index + 2], ">")
    ) {
      continue;
    }
    // `= input`, `= parameters`, or `= state.places`, and nothing read off it.
    const ownerIndex = isWord(tokens[index + 2], "state")
      ? index + 4
      : index + 2;
    // `= input.Queue`, or `= queue` where the local holds a place, and
    // nothing read off the place: the keys of the pattern are the place's
    // own, and none of them is renamed.
    const placeEnd =
      afterPlace(ownerIndex) ?? (holdsPlace(index + 2) ? index + 3 : undefined);
    const map =
      placeEnd !== undefined && !readsOn(placeEnd)
        ? noRenames
        : ownedBy(ownerIndex);
    if (
      map === undefined ||
      (map !== noRenames && isPunctuation(tokens[ownerIndex + 1], "."))
    ) {
      continue;
    }
    const open = openers.get(index);
    if (open !== undefined && isPunctuation(tokens[open], "{")) {
      patternOwners.set(open, map);
    }
  }

  /**
   * Whether the token stands where a record or a pattern has a key: straight
   * inside braces, first or after a comma. A word after a comma inside
   * parentheses or brackets is an argument or an element.
   */
  const atKey = (index: number): boolean => {
    const brace = enclosing[index] ?? -1;
    return (
      opensRecord(brace) &&
      (index - 1 === brace || isPunctuation(tokens[index - 1], ","))
    );
  };

  /**
   * Where the expression that a token stands in ends, for the tokens a
   * search has passed. A function whose body is another function ends where
   * that one does, so the search of one serves the functions it holds.
   */
  const expressionEnds = new Map<number, number>();

  /** The last token of a function's body, which starts at `start`. */
  const endOfBody = (start: number): number => {
    if (opensRecord(start)) {
      return closes.get(start) ?? tokens.length - 1;
    }
    // An expression runs to what ends it: a comma, a semicolon, or the
    // bracket that closes the group the function stands in.
    const passed: number[] = [];
    let index = start;
    let end = expressionEnds.get(index);
    while (end === undefined && index < tokens.length) {
      passed.push(index);
      const token = tokens[index]!;
      if (token.kind === "punctuation" && "{([".includes(token.text)) {
        index = (closes.get(index) ?? tokens.length - 1) + 1;
      } else if (token.kind === "punctuation" && "})],;".includes(token.text)) {
        end = index - 1;
      } else {
        index += 1;
      }
      end ??= expressionEnds.get(index);
    }
    end ??= index - 1;
    for (const at of passed) {
      expressionEnds.set(at, end);
    }
    return end;
  };

  /**
   * Where each word stands as a local, in the order of the code: neither a
   * property read with a dot nor a key another local takes the value of.
   * Read off the code once, when a local is first renamed.
   */
  let localsByWord: Map<string, number[]> | undefined;
  const localsCalled = (word: string): readonly number[] => {
    if (localsByWord === undefined) {
      localsByWord = new Map();
      for (const [index, token] of tokens.entries()) {
        if (token.kind !== "word") {
          continue;
        }
        const isProperty =
          isPunctuation(tokens[index - 1], ".") &&
          !isPunctuation(tokens[index - 2], ".");
        const isKey = atKey(index) && isPunctuation(tokens[index + 1], ":");
        if (isProperty || isKey) {
          continue;
        }
        const places = localsByWord.get(token.text);
        if (places === undefined) {
          localsByWord.set(token.text, [index]);
        } else {
          places.push(index);
        }
      }
    }
    return localsByWord.get(word) ?? [];
  };

  /** The last token of the function that renamed the local at a token, by the token's index. */
  const renamedThrough = new Map<number, number>();

  /**
   * Renames the local `name` in the tokens from `from` to `to`, a function
   * with its parameters. Every word of that name changes, so two locals of
   * one name stay two locals of one name. Nothing changes where a local is
   * called `renamed` already: the two would become one.
   */
  const renameLocal = (
    name: string,
    renamed: string,
    from: number,
    to: number,
  ): void => {
    const taken = localsCalled(renamed);
    const firstTaken = taken[firstFrom(taken, from)];
    if (firstTaken !== undefined && firstTaken <= to) {
      return;
    }
    const locals = localsCalled(name);
    for (let at = firstFrom(locals, from); at < locals.length; at++) {
      const index = locals[at]!;
      if (index > to) {
        break;
      }
      const through = renamedThrough.get(index);
      if (through === undefined) {
        const token = tokens[index]!;
        settled.add(index);
        edits.push({ from: token.from, to: token.to, text: renamed });
      }
      if (through === undefined || through < to) {
        renamedThrough.set(index, to);
      }
    }
  };

  // `({ name }) => …`: the compiler takes no `{ renamed: name }` among the
  // parameters of a function, so there the local takes the new name too, in
  // the pattern and wherever the function reads it. A function comes before
  // the ones it holds, so what it renames is done when theirs is asked for.
  for (const open of tokens.keys()) {
    const close = closes.get(open);
    if (close === undefined || !holdsParameters(open, close)) {
      continue;
    }
    const bodyEnd = endOfBody(beforeArrow(close) ? close + 3 : close + 1);
    for (let pattern = open + 1; pattern < close; pattern = past(pattern)) {
      if (enclosing[pattern] !== open || !opensRecord(pattern)) {
        continue;
      }
      const patternEnd = closes.get(pattern) ?? close;
      for (let index = pattern + 1; index < patternEnd; index = past(index)) {
        const token = tokens[index]!;
        const next = tokens[index + 1];
        if (
          token.kind !== "word" ||
          enclosing[index] !== pattern ||
          !atKey(index) ||
          !(isPunctuation(next, ",") || isPunctuation(next, "}"))
        ) {
          continue;
        }
        const renamed =
          placesByKey?.get(token.text) ?? renames.attributes?.get(token.text);
        if (renamed === undefined || renamed === token.text) {
          continue;
        }
        // Settled either way: the pattern stays as written where the local
        // cannot take the new name.
        settled.add(index);
        // A function around this one has renamed the local through a body
        // that holds this one.
        const renamedAlready = (renamedThrough.get(index) ?? -1) >= bodyEnd;
        if (identifier.test(renamed) && !renamedAlready) {
          renameLocal(token.text, renamed, open, bodyEnd);
        }
      }
    }
  }

  // The keys of records and patterns: `{ name: value }`, `{ "name": value }`
  // and the shorthand `{ name }`, which becomes `{ renamed: name }` so the
  // local the code goes on to read keeps its name.
  for (const [index, token] of tokens.entries()) {
    if (!atKey(index) || settled.has(index)) {
      continue;
    }
    const next = tokens[index + 1];
    const keyed = isPunctuation(next, ":");
    const shorthand = isPunctuation(next, ",") || isPunctuation(next, "}");
    const key =
      token.kind === "word"
        ? token.text
        : token.kind === "string" && keyed
          ? token.value
          : null;
    if (key === null || (!keyed && !shorthand)) {
      continue;
    }
    const owner = patternOwners.get(enclosing[index] ?? -1);
    const renamed =
      owner === undefined
        ? (placesByKey?.get(key) ?? renames.attributes?.get(key))
        : owner.get(key);
    if (renamed === undefined || renamed === key) {
      continue;
    }
    settled.add(index);
    const written = identifier.test(renamed)
      ? renamed
      : `${token.kind === "string" ? token.quote : '"'}${renamed}${token.kind === "string" ? token.quote : '"'}`;
    edits.push({
      from: token.from,
      to: token.to,
      text: keyed ? written : `${written}: ${key}`,
    });
  }

  // Any other `.name`: a token attribute.
  if (renames.attributes && renames.attributes.size > 0) {
    // Except what is read straight off a place, which is the place's own:
    // `input.Queue.count` is how many tokens it holds, and so is
    // `queue.count` where the local holds the place. An attribute is read
    // off a token, as in `input.Queue[0].count`.
    for (const index of tokens.keys()) {
      let after =
        afterPlace(index) ?? (holdsPlace(index) ? index + 1 : undefined);
      if (after === undefined) {
        continue;
      }
      if (isPunctuation(tokens[after], "?")) {
        after += 1;
      }
      if (
        isPunctuation(tokens[after], ".") &&
        tokens[after + 1]?.kind === "word"
      ) {
        settled.add(after + 1);
      }
    }
    for (const [index, token] of tokens.entries()) {
      if (
        token.kind !== "word" ||
        settled.has(index) ||
        !isPunctuation(tokens[index - 1], ".") ||
        // `?.` and `...` are not a read of a property by this name alone.
        isPunctuation(tokens[index - 2], ".")
      ) {
        continue;
      }
      const renamed = renames.attributes.get(token.text);
      if (renamed !== undefined && renamed !== token.text) {
        edits.push({ from: token.from, to: token.to, text: renamed });
      }
    }
  }

  if (edits.length === 0) {
    return { code, count: 0, read: true };
  }
  edits.sort((left, right) => left.from - right.from);
  let rewritten = "";
  let cursor = 0;
  for (const edit of edits) {
    if (edit.from < cursor) {
      continue;
    }
    rewritten += code.slice(cursor, edit.from) + edit.text;
    cursor = edit.to;
  }
  return {
    code: rewritten + code.slice(cursor),
    count: edits.length,
    read: true,
  };
};
