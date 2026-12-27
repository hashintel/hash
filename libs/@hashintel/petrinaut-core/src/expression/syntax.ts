/** The tokens and the tree of an expression. The grammar is in the README. */

export type ExpressionToken = {
  kind:
    | "number"
    | "name"
    | "quotedName"
    /** A text between single quotes: `'contract'`. A quote inside it is written twice. */
    | "text"
    /** `and`, `or`, `not`, `true`, `false`, in any case. */
    | "keyword"
    | "operator"
    | "open"
    | "close"
    /** `[` and `]`, around a time window. */
    | "openBracket"
    | "closeBracket"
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
  | "or";

/** Whether an operator computes a number from two numbers. */
export const isArithmetic = (
  operator: BinaryOperator,
): operator is ArithmeticOperator => "+-*/^".includes(operator);

export type Span = { from: number; to: number };

/** A time window as the text writes it, brackets included: `[0, 10]`. */
export type WindowNode = Span & {
  /** What is written between the brackets: two numbers in a window that checks. */
  bounds: ExpressionNode[];
  /** The position of each comma between two bounds. */
  separators: number[];
  /** False where the text ends before the closing bracket. */
  closed: boolean;
};

export type CallNode = Span & {
  kind: "call";
  /** The name in capitals, whether or not a function has it. */
  callee: string;
  calleeSpan: Span;
  /** The window written between the name and the arguments: `ALWAYS[0, 10](…)`. */
  window?: WindowNode;
  args: ExpressionNode[];
  /** Where the arguments start: right after the opening parenthesis. */
  argsFrom: number;
  /** The position of each comma between two arguments. */
  separators: number[];
  /** False where the text ends before the closing parenthesis. */
  closed: boolean;
};

export type ReferenceNode = Span & { kind: "reference"; name: string };

/** `target.name`: the `.count` of a list of tokens. */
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

export type ExpressionNode =
  | (Span & { kind: "number"; value: number })
  | (Span & { kind: "boolean"; value: boolean })
  /** A text written out between single quotes. `value` is what the quotes hold. */
  | (Span & { kind: "text"; value: string })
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

const keywords = ["and", "or", "not", "true", "false"] as const;

type Keyword = (typeof keywords)[number];

/** A stretch of time counted from the instant a condition is judged at. */
export type TimeWindow = { from: number; to: number };

/** The window a call writes with two numbers, or null for the rest of the run. */
export const windowOf = (call: CallNode): TimeWindow | null => {
  const [from, to] = call.window?.bounds ?? [];
  return from?.kind === "number" && to?.kind === "number"
    ? { from: from.value, to: to.value }
    : null;
};

/** The word of a condition that `word` is, in any case, or null for a name. */
export const keywordOf = (word: string): Keyword | null => {
  const lowered = word.toLowerCase();
  return (keywords as readonly string[]).includes(lowered)
    ? (lowered as Keyword)
    : null;
};

/** The word a text starts with: what a name is written as without quotes. */
export const wordPattern = /^[A-Za-z_][A-Za-z0-9_]*/u;

/** A text as it is written in an expression: between single quotes, with each quote it holds written twice. */
export const writeText = (value: string): string =>
  `'${value.replaceAll("'", "''")}'`;

/** What a text written between single quotes holds. */
export const readText = (written: string): string =>
  written.slice(1, -1).replaceAll("''", "'");

/** A name as it is written in an expression: quoted unless it is one word that is no keyword. */
export const writeName = (name: string): string =>
  wordPattern.exec(name)?.[0] === name && keywordOf(name) === null
    ? name
    : `"${name}"`;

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
      for (const part of [...(node.window?.bounds ?? []), ...node.args]) {
        walkExpression(part, visit);
      }
      break;
    case "group":
      walkExpression(node.inner, visit);
      break;
    case "access":
      walkExpression(node.target, visit);
      break;
    case "number":
    case "boolean":
    case "text":
    case "reference":
    case "path":
    case "missing":
      break;
  }
};
