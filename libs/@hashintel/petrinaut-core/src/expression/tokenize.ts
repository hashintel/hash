import { keywordOf, wordPattern, type ExpressionToken } from "./syntax";

const numberPattern = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/u;
const quotedPattern = /^"[^"\n\r\u2028\u2029]*"/u;
/** A quote inside a text is written twice: `'driver''s seat'`. */
const textPattern = /^'(?:[^'\n\r\u2028\u2029]|'')*'/u;
/** Longest first: `<=` is read before `<`. */
const operators = [
  "<=",
  ">=",
  "<>",
  "==",
  "!=",
  "&&",
  "||",
  "!",
  "+",
  "-",
  "*",
  "/",
  "^",
  "<",
  ">",
  "=",
  ".",
];

/** Cuts an expression into tokens. A character it cannot read is a token of its own. */
export const tokenizeExpression = (text: string): ExpressionToken[] => {
  const tokens: ExpressionToken[] = [];
  let position = 0;
  const push = (kind: ExpressionToken["kind"], length: number) => {
    tokens.push({
      kind,
      text: text.slice(position, position + length),
      from: position,
      to: position + length,
    });
    position += length;
  };

  while (position < text.length) {
    const character = text.charAt(position);
    const rest = text.slice(position);
    if (/\s/u.test(character)) {
      position += 1;
      continue;
    }
    const numberMatch = numberPattern.exec(rest);
    const nameMatch = wordPattern.exec(rest);
    const quotedMatch = quotedPattern.exec(rest);
    const textMatch = textPattern.exec(rest);
    const operator = operators.find((candidate) => rest.startsWith(candidate));
    if (numberMatch) {
      push("number", numberMatch[0].length);
    } else if (nameMatch) {
      push(
        keywordOf(nameMatch[0]) === null ? "name" : "keyword",
        nameMatch[0].length,
      );
    } else if (quotedMatch) {
      push("quotedName", quotedMatch[0].length);
    } else if (textMatch) {
      push("text", textMatch[0].length);
    } else if (operator) {
      push("operator", operator.length);
    } else if (character === "(") {
      push("open", 1);
    } else if (character === ")") {
      push("close", 1);
    } else if (character === "[") {
      push("openBracket", 1);
    } else if (character === "]") {
      push("closeBracket", 1);
    } else if (character === ",") {
      push("comma", 1);
    } else if (character === '"' || character === "'") {
      // An opening quote with no closing one: the rest of the text is the
      // name, or the text.
      push("unknown", rest.length);
    } else {
      push("unknown", 1);
    }
  }
  return tokens;
};
