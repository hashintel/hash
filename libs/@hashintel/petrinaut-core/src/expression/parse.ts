import {
  keywordOf,
  readText,
  type BinaryOperator,
  type CallNode,
  type ExpressionDiagnostic,
  type ExpressionNode,
  type ExpressionToken,
  type WindowNode,
} from "./syntax";

/** How tightly an operator binds: a higher one is read first. */
const precedence: Record<BinaryOperator, number> = {
  or: 2,
  and: 3,
  "<": 5,
  "<=": 5,
  ">": 5,
  ">=": 5,
  "=": 5,
  "<>": 5,
  "+": 6,
  "-": 6,
  "*": 7,
  "/": 7,
  "^": 9,
};
/** `not` takes a comparison; `-` takes a power, so `-a ^ 2` is `-(a ^ 2)`. */
const notOperand = 5;
const negateOperand = 8;
/** `!` takes one operand and no operator after it, as in TypeScript. */
const bangOperand = 10;
/** `a ^ b ^ c` is `a ^ (b ^ c)`. */
const rightAssociative = new Set<BinaryOperator>(["^"]);

/** The TypeScript spellings are read as the operators they mean. */
const operatorSpellings: Record<string, BinaryOperator> = {
  "==": "=",
  "!=": "<>",
  "&&": "and",
  "||": "or",
};

/**
 * The most tokens of a text that is parsed. Every walk of a tree calls
 * itself once per level, and a chain of operators is one level per operator.
 * The compile of a body has the least room: a text at this limit and at
 * `maxDepth` compiles in under a third of the call stack at its default size.
 */
const maxTokens = 250;
/**
 * The most levels a text nests: the operand of `-` or `NOT`, the right side
 * of an operator, what a parenthesis holds and an argument are each one
 * level deeper. A level takes more of the call stack than an operator of a
 * chain.
 */
const maxDepth = 32;

/** The operators of a comparison: one of them takes two sides, and no third. */
const comparators = new Set<BinaryOperator>(["<", "<=", ">", ">=", "=", "<>"]);

/** A token the grammar reads: any but a character the language has no use for. */
type ReadToken = ExpressionToken & {
  kind: Exclude<ExpressionToken["kind"], "unknown">;
};
const isRead = (token: ExpressionToken): token is ReadToken =>
  token.kind !== "unknown";

/** The binary operator a token writes, or null for a token that writes none. */
const binaryOperatorOf = (token: ExpressionToken): BinaryOperator | null => {
  if (token.kind === "keyword") {
    const keyword = keywordOf(token.text);
    return keyword === "and" || keyword === "or" ? keyword : null;
  }
  if (token.kind !== "operator") {
    return null;
  }
  const operator = operatorSpellings[token.text] ?? token.text;
  return operator in precedence ? (operator as BinaryOperator) : null;
};

/**
 * Parses the tokens of an expression by precedence. It reads to the end of
 * the text whatever it meets: a missing operand is a `missing` node, and what
 * it cannot place is reported and passed over, so a list keeps the items
 * written after it. A text of more than `maxTokens` tokens, or one that nests
 * more than `maxDepth` levels, is not read: it has no tree and one diagnostic.
 */
export const parseExpression = (
  written: readonly ExpressionToken[],
  textLength: number,
): { tree: ExpressionNode | null; diagnostics: ExpressionDiagnostic[] } => {
  const diagnostics: ExpressionDiagnostic[] = [];
  // A character the language has no use for is reported, and the text is
  // read as if it were not there.
  const tokens: ReadToken[] = [];
  /** The character passed over right before each token, and before the end of the text. */
  const passedBefore: (ExpressionToken | undefined)[] = [];
  let passed: ExpressionToken | undefined;
  for (const token of written) {
    if (isRead(token)) {
      tokens.push(token);
      passedBefore.push(passed);
      passed = undefined;
    } else {
      diagnostics.push({
        severity: "error",
        message: token.text.startsWith('"')
          ? 'A quoted name needs a closing ".'
          : token.text.startsWith("'")
            ? "A text needs a closing '."
            : `"${token.text}" is not part of an expression.`,
        from: token.from,
        to: token.to,
      });
      passed = token;
    }
  }
  passedBefore.push(passed);
  let index = 0;
  /** How many levels are being read around the token at hand, and the most that were. */
  let depth = 0;
  let deepest = 0;

  const peek = (): ReadToken | undefined => tokens[index];

  /** The answer for a text that is not read: no tree, and the reason over the whole text. */
  const refused = (message: string) => ({
    tree: null,
    diagnostics: [
      { severity: "error" as const, message, from: 0, to: textLength },
    ],
  });

  /** Reports what was expected at the token found in its place, or at the end. */
  const expected = (what: string): void => {
    const found = peek();
    // Before a comma or what closes a list there is still room to write it.
    if (
      found?.kind === "close" ||
      found?.kind === "closeBracket" ||
      found?.kind === "comma"
    ) {
      diagnostics.push({
        severity: "incomplete",
        message: `Expected ${what}.`,
        from: found.from,
        to: found.from,
      });
      return;
    }
    diagnostics.push(
      found
        ? {
            severity: "error",
            message: `Expected ${what}, found "${found.text}".`,
            from: found.from,
            to: found.to,
          }
        : {
            severity: "incomplete",
            message: `Expected ${what}.`,
            from: textLength,
            to: textLength,
          },
    );
  };

  /**
   * The node that stands where a value lacks. The lack is reported, unless a
   * character passed over stands there: that one is reported already.
   */
  const missing = (): ExpressionNode => {
    const standsThere = passedBefore[index];
    if (standsThere) {
      return { kind: "missing", from: standsThere.from, to: standsThere.to };
    }
    expected("a value");
    const at = peek()?.from ?? textLength;
    return { kind: "missing", from: at, to: at };
  };

  /** Reads what closes a parenthesis or a bracket. Answers where the text it closes ends. */
  const closing = (
    closes: "close" | "closeBracket",
  ): { to: number; closed: boolean } => {
    const token = peek();
    if (token?.kind === closes) {
      index += 1;
      return { to: token.to, closed: true };
    }
    expected(closes === "close" ? '")"' : '"]"');
    return { to: token ? token.from : textLength, closed: false };
  };

  /** Reports a token that follows a whole expression with no operator between them. */
  const unplaced = (token: ReadToken): void => {
    diagnostics.push({
      severity: "error",
      message: `Expected an operator before "${token.text}".`,
      from: token.from,
      to: token.to,
    });
  };

  /**
   * Passes over what follows an expression inside a parenthesis or a bracket
   * and is neither a comma nor what closes it, each token reported: it has no
   * place there. What a parenthesis or a bracket opens in it is passed over
   * with it, so a list goes on at its own next comma.
   */
  const passUnplaced = (): void => {
    let nested = 0;
    for (let token = peek(); token; token = peek()) {
      const closes = token.kind === "close" || token.kind === "closeBracket";
      if (nested === 0 && (closes || token.kind === "comma")) {
        return;
      }
      if (token.kind === "open" || token.kind === "openBracket") {
        nested += 1;
      } else if (closes) {
        nested -= 1;
      }
      unplaced(token);
      index += 1;
    }
  };

  /**
   * What is written between an opening parenthesis or bracket, already read,
   * and the one that closes it: the items, the position of each comma, and
   * where the list ends. `parseInner` reads one item.
   */
  const parseList = (
    closes: "close" | "closeBracket",
    parseInner: () => ExpressionNode,
  ) => {
    const items: ExpressionNode[] = [];
    const separators: number[] = [];
    if (peek()?.kind !== closes) {
      for (;;) {
        items.push(parseInner());
        passUnplaced();
        const comma = peek();
        if (comma?.kind !== "comma") {
          break;
        }
        separators.push(comma.from);
        index += 1;
      }
    }
    return { items, separators, ...closing(closes) };
  };

  /**
   * A call, read from after its name: a time window in square brackets where
   * the text has one, then the arguments. `parseInner` reads one argument.
   */
  const parseCall = (
    name: ReadToken,
    parseInner: () => ExpressionNode,
  ): CallNode => {
    const bracket = peek();
    let window: WindowNode | undefined;
    if (bracket?.kind === "openBracket") {
      index += 1;
      const { items: bounds, ...rest } = parseList("closeBracket", parseInner);
      window = { bounds, ...rest, from: bracket.from };
    }
    const head = {
      kind: "call" as const,
      callee: name.text.toUpperCase(),
      calleeSpan: { from: name.from, to: name.to },
      ...(window ? { window } : {}),
      from: name.from,
    };
    const open = peek();
    if (open?.kind !== "open") {
      // Only after a window: a name is a call by its parenthesis or its window.
      const at = window?.to ?? name.to;
      if (window?.closed) {
        expected('"(" after the window');
      }
      return {
        ...head,
        args: [],
        argsFrom: at,
        separators: [],
        closed: false,
        to: at,
      };
    }
    index += 1;
    const { items: args, ...rest } = parseList("close", parseInner);
    return { ...head, args, argsFrom: open.to, ...rest };
  };

  /** The name after a dot, where there is one: the dot is already read. */
  const parseMember = (dot: ReadToken) => {
    const named = peek();
    if (named?.kind === "name") {
      index += 1;
      return {
        attribute: named.text,
        attributeSpan: { from: named.from, to: named.to },
        to: named.to,
      };
    }
    expected("a name after the dot");
    return {
      attribute: "",
      attributeSpan: { from: dot.to, to: dot.to },
      to: dot.to,
    };
  };

  /**
   * One operand with the operators written before it. `parseBinary` reads a
   * whole expression of at least the given precedence.
   */
  const parseOperand = (
    parseBinary: (minimum: number) => ExpressionNode,
  ): ExpressionNode => {
    const token = peek();
    if (!token) {
      return missing();
    }
    const next = tokens[index + 1];
    /** The operator at hand, applied to the operand after it. */
    const unary = (operator: "-" | "not", minimum: number): ExpressionNode => {
      index += 1;
      const operand = parseBinary(minimum);
      return {
        kind: "unary",
        operator,
        operand,
        from: token.from,
        to: operand.to,
      };
    };
    switch (token.kind) {
      case "number": {
        index += 1;
        const value = Number(token.text);
        if (Number.isFinite(value)) {
          return { kind: "number", value, from: token.from, to: token.to };
        }
        diagnostics.push({
          severity: "error",
          message: "A number goes up to about 1.8e308, and this one is larger.",
          from: token.from,
          to: token.to,
        });
        return { kind: "missing", from: token.from, to: token.to };
      }
      case "operator": {
        if (token.text === ".") {
          index += 1;
          return { kind: "path", ...parseMember(token), from: token.from };
        }
        if (token.text === "!") {
          return unary("not", bangOperand);
        }
        return token.text === "-" ? unary("-", negateOperand) : missing();
      }
      case "keyword": {
        const keyword = keywordOf(token.text)!;
        if (keyword === "true" || keyword === "false") {
          index += 1;
          return {
            kind: "boolean",
            value: keyword === "true",
            from: token.from,
            to: token.to,
          };
        }
        if (keyword === "not") {
          return unary("not", notOperand);
        }
        return missing();
      }
      case "open": {
        index += 1;
        const inner = parseBinary(0);
        passUnplaced();
        const { to } = closing("close");
        return { kind: "group", inner, from: token.from, to };
      }
      case "openBracket": {
        // A window away from the name of a function. It is read whole, so
        // that what it holds is not reported token by token.
        index += 1;
        const { to } = parseList("closeBracket", () => parseBinary(0));
        diagnostics.push({
          severity: "error",
          message:
            "A time window is written right after the name of its function, as in ALWAYS[0, 10](…).",
          from: token.from,
          to,
        });
        return { kind: "missing", from: token.from, to };
      }
      case "name":
        if (next?.kind === "open" || next?.kind === "openBracket") {
          index += 1;
          return parseCall(token, () => parseBinary(0));
        }
        index += 1;
        return {
          kind: "reference",
          name: token.text,
          from: token.from,
          to: token.to,
        };
      case "quotedName":
        index += 1;
        return {
          kind: "reference",
          name: token.text.slice(1, -1),
          from: token.from,
          to: token.to,
        };
      case "text":
        index += 1;
        return {
          kind: "text",
          value: readText(token.text),
          from: token.from,
          to: token.to,
        };
      case "close":
      case "closeBracket":
      case "comma":
        return missing();
    }
  };

  /**
   * An operand, what is read after a dot on it, and every operator after it
   * that binds at least as tightly as `minimum`, each with its right side.
   */
  const parseBinary = (minimum: number): ExpressionNode => {
    deepest = Math.max(deepest, depth);
    if (depth > maxDepth) {
      // Nothing more is read, so every level around this one ends.
      index = tokens.length;
      return { kind: "missing", from: textLength, to: textLength };
    }
    depth += 1;
    let left = parseOperand(parseBinary);
    // `.name` after an operand: the `.count` of a list.
    for (;;) {
      const dot = peek();
      if (dot?.kind !== "operator" || dot.text !== ".") {
        break;
      }
      index += 1;
      left = {
        kind: "access",
        target: left,
        ...parseMember(dot),
        from: left.from,
      };
    }
    for (;;) {
      const token = peek();
      const operator = token ? binaryOperatorOf(token) : null;
      if (!token || operator === null || precedence[operator] < minimum) {
        break;
      }
      // `a < b < c` compares the answer of `a < b` with `c`, which is no range.
      if (
        comparators.has(operator) &&
        left.kind === "binary" &&
        comparators.has(left.operator)
      ) {
        diagnostics.push({
          severity: "error",
          message:
            "A comparison has two sides. For a range, write two with AND between them, as in 0 < rate AND rate < 10.",
          from: token.from,
          to: token.to,
        });
      }
      index += 1;
      const right = parseBinary(
        precedence[operator] + (rightAssociative.has(operator) ? 0 : 1),
      );
      left = {
        kind: "binary",
        operator,
        left,
        right,
        from: left.from,
        to: right.to,
      };
    }
    depth -= 1;
    return left;
  };

  if (written.length > maxTokens) {
    return refused("This expression is too long to check.");
  }
  if (tokens.length === 0) {
    return { tree: null, diagnostics };
  }

  const tree = parseBinary(0);
  if (deepest > maxDepth) {
    return refused("This expression is nested too deeply to check.");
  }
  // What follows a whole expression has no place in it: report each token once.
  tokens.slice(index).forEach(unplaced);
  return { tree, diagnostics };
};
