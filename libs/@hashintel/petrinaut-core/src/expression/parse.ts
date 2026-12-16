import {
  keywordOf,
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
 * it cannot place is reported and skipped.
 */
export const parseExpression = (
  tokens: readonly ExpressionToken[],
  textLength: number,
): { tree: ExpressionNode | null; diagnostics: ExpressionDiagnostic[] } => {
  const diagnostics: ExpressionDiagnostic[] = [];
  let index = 0;

  const peek = (): ExpressionToken | undefined => tokens[index];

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

  const missing = (): ExpressionNode => {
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
      items.push(parseInner());
      while (peek()?.kind === "comma") {
        separators.push(peek()!.from);
        index += 1;
        items.push(parseInner());
      }
    }
    return { items, separators, ...closing(closes) };
  };

  /**
   * A call, read from after its name: a time window in square brackets where
   * the text has one, then the arguments. `parseInner` reads one argument.
   */
  const parseCall = (
    name: ExpressionToken,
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
  const parseMember = (dot: ExpressionToken) => {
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
      case "number":
        index += 1;
        return {
          kind: "number",
          value: Number(token.text),
          from: token.from,
          to: token.to,
        };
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
      case "close":
      case "closeBracket":
      case "comma":
      case "unknown":
        return missing();
    }
  };

  const parseBinary = (minimum: number): ExpressionNode => {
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
      if (operator === null || precedence[operator] < minimum) {
        return left;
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
  };

  if (tokens.length === 0) {
    return { tree: null, diagnostics };
  }

  const tree = parseBinary(0);
  // What follows a whole expression has no place in it: report each token once.
  for (const token of tokens.slice(index)) {
    let message = `Expected an operator before "${token.text}".`;
    if (token.kind === "unknown") {
      message = token.text.startsWith('"')
        ? 'A quoted name needs a closing ".'
        : `"${token.text}" is not part of an expression.`;
    }
    diagnostics.push({
      severity: "error",
      message,
      from: token.from,
      to: token.to,
    });
  }
  return { tree, diagnostics };
};
