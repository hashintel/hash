/**
 * Renames what a piece of user code reads of the net: the places it reads
 * through `input` and `state.places` or returns as the keys of a record, the
 * parameters it reads through `parameters` and `scenario`, and the token
 * attributes it reads or writes.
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
 * code once the name it reads is gone.
 *
 * A document is rewritten as it loads, whatever its code holds, so the time
 * this takes grows with the length of the code and no faster: the brackets
 * are paired once, and what is asked of them after is looked up.
 */

/**
 * What a former name is looked up in for the name it has now. A map is one.
 * `get` is asked for a name only where the code reads the net by it.
 */
export type NameLookup = Pick<ReadonlyMap<string, string>, "get" | "size">;

export type CodeRenames = {
  /**
   * Places by the name code reads them by: a key of `input`, of
   * `state.places`, and of the record a kernel or a scenario's code returns.
   * A port of an instance is named `<instance>::<port>`.
   */
  places?: NameLookup;
  /** What is read after `parameters.`. */
  parameters?: NameLookup;
  /** What is read after `scenario.`. */
  scenarioParameters?: NameLookup;
  /**
   * Token attributes: any other property read with a dot, and any key of a
   * record or of a destructuring pattern. A property read straight off a
   * place is not one: `input.Queue.count` is the number of its tokens.
   */
  attributes?: NameLookup;
};

/** The lookups of `renames` that are there, one per kind of name. */
const nameLookups = (renames: CodeRenames): NameLookup[] =>
  [
    renames.places,
    renames.parameters,
    renames.scenarioParameters,
    renames.attributes,
  ].filter((lookup) => lookup !== undefined);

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
 * How deep JSX elements are read inside one another. An element is read by
 * a function that calls itself for the elements inside it, and code nested
 * deeper than a person writes would run that out of stack.
 */
const maxElementDepth = 200;

/**
 * The tokens of JavaScript source, as far as renaming needs them: words,
 * plain string literals with their value, punctuation one character at a
 * time, and everything else skipped whole. The expressions inside a
 * template literal are read as code. With `jsx`, so are the expressions
 * inside a JSX element, whose tags and text are skipped. Null where the text
 * cannot be read to its end: an unfinished string, comment or element, or
 * elements nested deeper than `maxElementDepth`.
 */
const tokenize = (code: string, jsx: boolean): Token[] | null => {
  const tokens: Token[] = [];
  /** Ends of the template literals an expression is being read inside of. */
  const templateDepths: number[] = [];
  let braceDepth = 0;
  /** How many JSX elements the one being read stands inside of, itself counted. */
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
  const readElement = (): boolean => {
    if (elementDepth === maxElementDepth) {
      return false;
    }
    elementDepth += 1;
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
          elementDepth -= 1;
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
        elementDepth -= 1;
        return true;
      } else if (char === "<") {
        skipped(from);
        if (!readElement()) {
          return false;
        }
        from = position;
      } else {
        position += 1;
      }
    }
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

/** Where the ascending `indexes` first hold `from` or more: their length where none does. */
const firstAtOrAfter = (indexes: readonly number[], from: number): number => {
  let low = 0;
  let high = indexes.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (indexes[middle]! < from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/** The list `lists` keeps for `key`, made where it has none yet. */
const listFor = (lists: Map<number, number[]>, key: number): number[] => {
  let list = lists.get(key);
  if (list === undefined) {
    list = [];
    lists.set(key, list);
  }
  return list;
};

/** What the keys of a pattern are looked up in where none of them is a name the net gives. */
const noRenames: NameLookup = new Map();

type Edit = { from: number; to: number; text: string };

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
  { jsx = false }: { jsx?: boolean } = {},
): boolean => code.trim() === "" || tokenize(code, jsx) !== null;

/**
 * `code` with the names of `renames` written as their new names, wherever
 * the code reads the net by one of them. Code no rename concerns comes back
 * as it is, the same string.
 *
 * `jsx` says the code may hold JSX, as a visualizer does. It is off for
 * every other code: there a `<` after an operator is a comparison or a type
 * argument.
 */
export const rewriteCodeReferences = (
  code: string,
  renames: CodeRenames,
  { jsx = false }: { jsx?: boolean } = {},
): RewrittenCode => {
  const hasRenames = nameLookups(renames).some((lookup) => lookup.size > 0);
  if (!hasRenames || code.trim() === "") {
    return { code, count: 0, read: true };
  }
  const tokens = tokenize(code, jsx);
  if (tokens === null) {
    return { code, count: 0, read: false };
  }

  const edits: Edit[] = [];
  /** The tokens an edit already covers, by index. */
  const settled = new Set<number>();

  /** Whether the token is the last word of what code reads places off: `input`, or the `places` of `state.places`. */
  const ownsPlaces = (index: number): boolean => {
    const owner = tokens[index];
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

  /** What a name read after `owner.` is looked up in, where the owner is one the net gives. */
  const ownedBy = (index: number): NameLookup | undefined => {
    // `index` is the token of the owner's last word: `input`, `parameters`,
    // `scenario`, or the `places` of `state.places`.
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

  /** Whether the token opens a record or a pattern: a brace that is not that of a JSX expression. */
  const opensRecord = (index: number): boolean => {
    const token = tokens[index];
    return (
      token?.kind === "punctuation" &&
      token.text === "{" &&
      token.container !== true
    );
  };

  // The brackets of the code, read once: where each one closes, the one each
  // token stands straight inside of, and the words and the records straight
  // inside each. `braceOpens` gives the brace a closing brace closes where
  // the braces are counted alone, which is how a pattern is found.
  const closes = new Map<number, number>();
  const enclosing: number[] = [];
  const wordsIn = new Map<number, number[]>();
  const recordsIn = new Map<number, number[]>();
  const braceOpens = new Map<number, number>();
  const opened: number[] = [];
  const openBraces: number[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.kind === "punctuation" && "})]".includes(token.text)) {
      const opener = opened.pop();
      if (opener !== undefined) {
        closes.set(opener, index);
      }
    }
    if (isPunctuation(token, "}")) {
      const brace = openBraces.pop();
      if (brace !== undefined) {
        braceOpens.set(index, brace);
      }
    }
    const inside = opened.at(-1) ?? -1;
    enclosing[index] = inside;
    if (inside >= 0 && token.kind === "word") {
      listFor(wordsIn, inside).push(index);
    } else if (inside >= 0 && opensRecord(index)) {
      listFor(recordsIn, inside).push(index);
    }
    if (token.kind === "punctuation" && "{([".includes(token.text)) {
      opened.push(index);
    }
    if (isPunctuation(token, "{")) {
      openBraces.push(index);
    }
  }

  // `const { name } = owner`: the keys of the pattern are names of the owner.
  const patternOwners = new Map<number, NameLookup>();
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
    // `= input.Queue`, and nothing read off the place: the keys of the
    // pattern are the place's own, and none of them is renamed.
    const placeEnd = afterPlace(ownerIndex);
    const readsOn =
      placeEnd !== undefined &&
      (isPunctuation(tokens[placeEnd], ".") ||
        isPunctuation(tokens[placeEnd], "[") ||
        isPunctuation(tokens[placeEnd], "(") ||
        (isPunctuation(tokens[placeEnd], "?") &&
          isPunctuation(tokens[placeEnd + 1], ".")));
    const map =
      placeEnd !== undefined && !readsOn ? noRenames : ownedBy(ownerIndex);
    if (
      map === undefined ||
      (map !== noRenames && isPunctuation(tokens[ownerIndex + 1], "."))
    ) {
      continue;
    }
    const open = braceOpens.get(index);
    if (open !== undefined) {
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

  /** Where the expression ends that each token stands in, for the tokens `endOfBody` has gone over. */
  const expressionEnds = new Map<number, number>();

  /** The last token of a function's body, which starts at `start`. */
  const endOfBody = (start: number): number => {
    if (opensRecord(start)) {
      return closes.get(start) ?? tokens.length - 1;
    }
    // An expression runs to what ends it: a comma, a semicolon, or the
    // bracket that closes the group the function stands in. The body of a
    // function in the body of another ends where that one does, so each
    // token is gone over once for all of them.
    const walked: number[] = [];
    let end: number | undefined;
    let index = start;
    while (index < tokens.length) {
      end = expressionEnds.get(index);
      if (end !== undefined) {
        break;
      }
      walked.push(index);
      const token = tokens[index]!;
      if (token.kind === "punctuation" && "{([".includes(token.text)) {
        index = (closes.get(index) ?? tokens.length - 1) + 1;
        continue;
      }
      if (token.kind === "punctuation" && "})],;".includes(token.text)) {
        break;
      }
      index += 1;
    }
    end ??= index - 1;
    for (const at of walked) {
      expressionEnds.set(at, end);
    }
    return end;
  };

  /**
   * The words that can be a local, by their text and in the order of the
   * code: no property read after a dot, and no key of a record. `next` leads
   * from each to the first one after it that no edit has renamed yet.
   */
  let locals: Map<string, { at: number[]; next?: number[] }> | undefined;
  const localsNamed = (name: string): { at: number[]; next?: number[] } => {
    if (locals === undefined) {
      locals = new Map();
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
        const named = locals.get(token.text);
        if (named === undefined) {
          locals.set(token.text, { at: [index] });
        } else {
          named.at.push(index);
        }
      }
    }
    let named = locals.get(name);
    if (named === undefined) {
      named = { at: [] };
      locals.set(name, named);
    }
    return named;
  };

  /**
   * Renames the local `name` in the tokens from `from` to `to`, a function
   * with its parameters. Every word of that name changes, so two locals of
   * one name stay two locals of one name. Nothing changes where a local is
   * called `renamed` already: the two would become one. A local that a
   * function around this one renamed is not renamed again.
   */
  const renameLocal = (
    name: string,
    renamed: string,
    from: number,
    to: number,
  ): void => {
    const taken = localsNamed(renamed).at;
    const firstTaken = taken[firstAtOrAfter(taken, from)];
    if (firstTaken !== undefined && firstTaken <= to) {
      return;
    }
    const named = localsNamed(name);
    named.next ??= Array.from({ length: named.at.length + 1 }, (_, at) => at);
    const next = named.next;
    /** The first local from `start` on that is not renamed yet. */
    const notRenamedFrom = (start: number): number => {
      let found = start;
      while (next[found]! !== found) {
        found = next[found]!;
      }
      let passed = start;
      while (next[passed]! !== found) {
        const after = next[passed]!;
        next[passed] = found;
        passed = after;
      }
      return found;
    };
    for (
      let at = notRenamedFrom(firstAtOrAfter(named.at, from));
      at < named.at.length && named.at[at]! <= to;
      at = notRenamedFrom(at)
    ) {
      const index = named.at[at]!;
      const token = tokens[index]!;
      settled.add(index);
      edits.push({ from: token.from, to: token.to, text: renamed });
      next[at] = at + 1;
    }
  };

  // `({ name }) => …`: the compiler takes no `{ renamed: name }` among the
  // parameters of a function, so there the local takes the new name too, in
  // the pattern and wherever the function reads it.
  for (const [open, close] of closes) {
    if (!isPunctuation(tokens[open], "(")) {
      continue;
    }
    const isArrow =
      isPunctuation(tokens[close + 1], "=") &&
      isPunctuation(tokens[close + 2], ">");
    const isDeclared =
      isWord(tokens[open - 1], "function") ||
      (tokens[open - 1]?.kind === "word" &&
        isWord(tokens[open - 2], "function"));
    if (!isArrow && !isDeclared) {
      continue;
    }
    const bodyEnd = endOfBody(isArrow ? close + 3 : close + 1);
    for (const pattern of recordsIn.get(open) ?? []) {
      for (const index of wordsIn.get(pattern) ?? []) {
        const token = tokens[index]!;
        const next = tokens[index + 1];
        if (
          token.kind !== "word" ||
          !atKey(index) ||
          !(isPunctuation(next, ",") || isPunctuation(next, "}"))
        ) {
          continue;
        }
        const renamed =
          renames.places?.get(token.text) ??
          renames.attributes?.get(token.text);
        if (renamed === undefined || renamed === token.text) {
          continue;
        }
        // Settled either way: the pattern stays as written where the local
        // cannot take the new name.
        settled.add(index);
        if (identifier.test(renamed)) {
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
        ? (renames.places?.get(key) ?? renames.attributes?.get(key))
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
    // `input.Queue.count` is how many tokens it holds. An attribute is read
    // off a token, as in `input.Queue[0].count`.
    for (const index of tokens.keys()) {
      let after = afterPlace(index);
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
