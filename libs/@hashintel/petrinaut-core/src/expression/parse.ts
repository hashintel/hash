import {
  keywordOf,
  nameOfToken,
  type BinaryOperator,
  type CallNode,
  type ExpressionDiagnostic,
  type ExpressionDialect,
  type ExpressionNode,
  type ExpressionToken,
  type LambdaNode,
} from "./syntax";

/** How tightly an operator binds: a higher one is read first. */
const precedence: Record<BinaryOperator, number> = {
  "=>": 1,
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
/** `a ^ b ^ c` is `a ^ (b ^ c)`, and `a => b => c` is `a => (b => c)`. */
const rightAssociative = new Set<BinaryOperator>(["^", "=>"]);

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
  dialect: ExpressionDialect = "formula",
): { tree: ExpressionNode | null; diagnostics: ExpressionDiagnostic[] } => {
  const diagnostics: ExpressionDiagnostic[] = [];
  let index = 0;

  const peek = (): ExpressionToken | undefined => tokens[index];

  /** Reports what was expected at the token found in its place, or at the end. */
  const expected = (what: string): void => {
    const found = peek();
    // Before a comma or a closing parenthesis there is still room to write it.
    if (found?.kind === "close" || found?.kind === "comma") {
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

  /** Reads the closing parenthesis. Answers where the parenthesized text ends. */
  const closeParenthesis = (): { to: number; closed: boolean } => {
    const token = peek();
    if (token?.kind === "close") {
      index += 1;
      return { to: token.to, closed: true };
    }
    expected('")"');
    return { to: token ? token.from : textLength, closed: false };
  };

  /**
   * A function of a token, where one starts here: `name =>`, or names in
   * parentheses before `=>`. Parentheses that hold a comma can only be its
   * parameters, so they are read as such before the arrow is written.
   */
  const parseLambda = (
    parseBinary: (minimum: number) => ExpressionNode,
  ): LambdaNode | null => {
    const first = peek()!;
    const isArrow = (token: ExpressionToken | undefined) =>
      token?.kind === "operator" && token.text === "=>";
    const params: LambdaNode["params"] = [];
    if (first.kind === "name" && isArrow(tokens[index + 1])) {
      params.push({ name: first.text, from: first.from, to: first.to });
      index += 2;
    } else if (first.kind === "open") {
      let end = index + 1;
      while (
        tokens[end]?.kind === "name" &&
        tokens[end + 1]?.kind === "comma"
      ) {
        end += 2;
      }
      const listed = end > index + 1;
      if (tokens[end]?.kind === "name") {
        end += 1;
      }
      const closed = tokens[end]?.kind === "close";
      if (!(closed && isArrow(tokens[end + 1])) && !listed) {
        return null;
      }
      for (let at = index + 1; at < end; at += 1) {
        const token = tokens[at]!;
        if (token.kind === "name") {
          params.push({ name: token.text, from: token.from, to: token.to });
        }
      }
      index = end;
      if (closed) {
        index += 1;
      } else {
        expected('")"');
      }
      if (isArrow(peek())) {
        index += 1;
      } else {
        expected('"=>", then what to compute');
      }
    } else {
      return null;
    }
    const body = parseBinary(0);
    return { kind: "lambda", params, body, from: first.from, to: body.to };
  };

  /**
   * A call, read from its opening parenthesis. `parseInner` reads one
   * argument. A method is given the list it is called on as its first.
   */
  const parseCall = (
    name: ExpressionToken,
    open: ExpressionToken,
    parseInner: () => ExpressionNode,
    method?: { receiver: ExpressionNode; dot: number },
  ): CallNode => {
    const args: ExpressionNode[] = method ? [method.receiver] : [];
    const separators: number[] = [];
    if (peek()?.kind !== "close") {
      args.push(parseInner());
      while (peek()?.kind === "comma") {
        separators.push(peek()!.from);
        index += 1;
        args.push(parseInner());
      }
    }
    const { to, closed } = closeParenthesis();
    return {
      kind: "call",
      callee: name.text.toUpperCase(),
      calleeSpan: { from: name.from, to: name.to },
      args,
      argsFrom: open.to,
      separators,
      closed,
      ...(method ? { method: { dot: method.dot } } : {}),
      from: method ? method.receiver.from : name.from,
      to,
    };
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
        // `.name`: an attribute of the token at hand.
        if (token.text === ".") {
          index += 1;
          return { kind: "path", ...parseMember(token), from: token.from };
        }
        if (token.text === "!") {
          index += 1;
          const operand = parseBinary(bangOperand);
          return {
            kind: "unary",
            operator: "not",
            operand,
            from: token.from,
            to: operand.to,
          };
        }
        if (token.text !== "-") {
          return missing();
        }
        index += 1;
        const operand = parseBinary(negateOperand);
        return {
          kind: "unary",
          operator: "-",
          operand,
          from: token.from,
          to: operand.to,
        };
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
          index += 1;
          const operand = parseBinary(notOperand);
          return {
            kind: "unary",
            operator: "not",
            operand,
            from: token.from,
            to: operand.to,
          };
        }
        if (keyword === "let") {
          index += 1;
          const named = peek();
          const nameSpan =
            named?.kind === "name"
              ? { from: named.from, to: named.to }
              : { from: token.to, to: token.to };
          if (named?.kind === "name") {
            index += 1;
          } else {
            expected("a name for the value");
          }
          const equals = peek();
          if (equals?.kind === "operator" && equals.text === "=") {
            index += 1;
          } else {
            expected('"="');
          }
          const value = parseBinary(0);
          const closing = peek();
          if (closing?.kind === "keyword" && keywordOf(closing.text) === "in") {
            index += 1;
          } else {
            expected('"in", then the expression that uses the value');
          }
          const body = parseBinary(0);
          return {
            kind: "let",
            name: named?.kind === "name" ? named.text : "",
            nameSpan,
            value,
            body,
            from: token.from,
            to: body.to,
          };
        }
        // `AND(a, b)` and `OR(a, b)`: the function forms of the two words.
        if ((keyword === "and" || keyword === "or") && next?.kind === "open") {
          index += 2;
          return parseCall(token, next, () => parseBinary(0));
        }
        return missing();
      }
      case "open": {
        index += 1;
        const inner = parseBinary(0);
        const { to } = closeParenthesis();
        return { kind: "group", inner, from: token.from, to };
      }
      case "name":
        if (next?.kind === "open") {
          index += 2;
          return parseCall(token, next, () => parseBinary(0));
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
          name: nameOfToken(token),
          from: token.from,
          to: token.to,
        };
      case "close":
      case "comma":
      case "unknown":
        return missing();
    }
  };

  const parseBinary = (minimum: number): ExpressionNode => {
    let left = parseOperand(parseBinary);
    // `.name` after an operand, any number of times: `.count`, an attribute,
    // or a method with its arguments.
    for (;;) {
      const dot = peek();
      if (dot?.kind !== "operator" || dot.text !== ".") {
        break;
      }
      index += 1;
      const named = peek();
      const open = tokens[index + 1];
      if (
        dialect === "fluent" &&
        named?.kind === "name" &&
        open?.kind === "open"
      ) {
        index += 2;
        left = parseCall(
          named,
          open,
          () => parseLambda(parseBinary) ?? parseBinary(0),
          { receiver: left, dot: dot.from },
        );
        continue;
      }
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
  while (index < tokens.length) {
    const token = tokens[index]!;
    diagnostics.push({
      severity: "error",
      message:
        token.kind === "unknown" && token.text.startsWith('"')
          ? 'A quoted name needs a closing ".'
          : token.kind === "unknown"
            ? `"${token.text}" is not part of an expression.`
            : `Expected an operator before "${token.text}".`,
      from: token.from,
      to: token.to,
    });
    index += 1;
  }
  return { tree, diagnostics };
};
