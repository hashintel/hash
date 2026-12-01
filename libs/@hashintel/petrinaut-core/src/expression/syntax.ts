/** The tokens and the tree of an expression. The grammar is in the README. */

/**
 * How an expression is written. `formula` writes a function before its
 * arguments and an attribute of the token at hand as `.name`. `fluent`
 * writes what works on a list as a method of it, given a function of the
 * token. Both are read into the same tree.
 */
export type ExpressionDialect = "formula" | "fluent";

export type ExpressionToken = {
  kind:
    | "number"
    | "name"
    | "quotedName"
    /** `and`, `or`, `not`, `true`, `false`, `let`, `in`, in any case. */
    | "keyword"
    | "operator"
    | "open"
    | "close"
    | "comma"
    | "unknown";
  /** The text as written, quotes included. */
  text: string;
  from: number;
  to: number;
};

type ArithmeticOperator = "+" | "-" | "*" | "/" | "^";
export type ComparisonOperator = "<" | "<=" | ">" | ">=" | "=" | "<>";
export type BinaryOperator =
  | ArithmeticOperator
  | ComparisonOperator
  | "and"
  | "or"
  | "=>";

export const isArithmetic = (
  operator: BinaryOperator,
): operator is ArithmeticOperator => "+-*/^".includes(operator);

export type Span = { from: number; to: number };

export type CallNode = Span & {
  kind: "call";
  /** The name in capitals, whether or not a function has it. */
  callee: string;
  calleeSpan: Span;
  /** For a method, the list it is called on comes first. */
  args: ExpressionNode[];
  /** Where the arguments start: right after the opening parenthesis. */
  argsFrom: number;
  /** The position of each comma between two arguments. */
  separators: number[];
  /** False where the text ends before the closing parenthesis. */
  closed: boolean;
  /**
   * Set where the call is written as a method of its first argument,
   * `list.name(…)`: the position of the dot before the name.
   */
  method?: { dot: number };
};

export type ReferenceNode = Span & { kind: "reference"; name: string };

/** `let name = value in body`: a value given a name for the length of `body`. */
export type LetNode = Span & {
  kind: "let";
  /** Empty where the text lacks the name. */
  name: string;
  nameSpan: Span;
  value: ExpressionNode;
  body: ExpressionNode;
};

/** `target.name`: the `.count` of a list, or an attribute of a named token. */
export type AccessNode = Span & {
  kind: "access";
  target: ExpressionNode;
  /** Empty where the text lacks the name. */
  attribute: string;
  attributeSpan: Span;
};

/** `.name`: an attribute of the token a function is computing on. */
export type PathNode = Span & {
  kind: "path";
  /** Empty where the text lacks the name. */
  attribute: string;
  attributeSpan: Span;
};

/** `token => body` or `(acc, token) => body`: what a method computes per token. */
export type LambdaNode = Span & {
  kind: "lambda";
  params: (Span & { name: string })[];
  body: ExpressionNode;
};

export type ExpressionNode =
  | (Span & { kind: "number"; value: number })
  | (Span & { kind: "boolean"; value: boolean })
  | ReferenceNode
  | (Span & { kind: "unary"; operator: "-" | "not"; operand: ExpressionNode })
  | (Span & {
      kind: "binary";
      operator: BinaryOperator;
      left: ExpressionNode;
      right: ExpressionNode;
    })
  | CallNode
  | AccessNode
  | PathNode
  | LambdaNode
  | LetNode
  /** Parentheses the text has: kept so formatting leaves them where they are. */
  | (Span & { kind: "group"; inner: ExpressionNode })
  /** Where the text lacks an operand: the tree stays whole around it. */
  | (Span & { kind: "missing" });

export type ExpressionDiagnostic = Span & {
  /**
   * `incomplete` is a text that more typing can still make valid: it ends
   * where an operand or a parenthesis is expected.
   */
  severity: "error" | "incomplete";
  message: string;
  /** One edit that resolves the diagnostic. */
  fix?: { label: string; replacement: string };
};

const keywords = ["and", "or", "not", "true", "false", "let", "in"] as const;

type Keyword = (typeof keywords)[number];

/** A stretch of time counted from the instant a condition is judged at. */
export type TimeWindow = { from: number; to: number };

/** The window two bounds written as numbers give, or null for the rest of the run. */
export const windowOf = (
  bounds: readonly ExpressionNode[],
): TimeWindow | null => {
  const [from, to] = bounds;
  return from?.kind === "number" && to?.kind === "number"
    ? { from: from.value, to: to.value }
    : null;
};

export const keywordOf = (word: string): Keyword | null => {
  const lowered = word.toLowerCase();
  return (keywords as readonly string[]).includes(lowered)
    ? (lowered as Keyword)
    : null;
};

const bareName = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** A name as it is written in an expression: quoted unless it is one word that is no keyword. */
export const writeName = (name: string): string =>
  bareName.test(name) && keywordOf(name) === null ? name : `"${name}"`;

/** Every node of a tree, a parent before its children, in the order of the text. */
export const walkExpression = (
  node: ExpressionNode,
  visit: (node: ExpressionNode) => void,
): void => {
  visit(node);
  switch (node.kind) {
    case "unary":
      walkExpression(node.operand, visit);
      break;
    case "binary":
      walkExpression(node.left, visit);
      walkExpression(node.right, visit);
      break;
    case "call":
      for (const arg of node.args) {
        walkExpression(arg, visit);
      }
      break;
    case "group":
      walkExpression(node.inner, visit);
      break;
    case "access":
      walkExpression(node.target, visit);
      break;
    case "lambda":
      walkExpression(node.body, visit);
      break;
    case "let":
      walkExpression(node.value, visit);
      walkExpression(node.body, visit);
      break;
    case "number":
    case "boolean":
    case "reference":
    case "path":
    case "missing":
      break;
  }
};
